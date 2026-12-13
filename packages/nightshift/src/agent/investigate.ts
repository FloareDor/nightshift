import { generateText, hasToolCall, stepCountIs, type LanguageModel, type StopCondition } from "ai";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exec } from "../exec.js";
import { changedFiles, checkFix, FORBIDDEN_PATH, fullDiff, type GateResult } from "../gate.js";
import { GitHub, type Deployment } from "../github.js";
import { postSlack, slackMessage } from "../slack.js";
import type { ErrorEvent, Finding } from "../types.js";
import { buildContext } from "./context.js";
import { SYSTEM, userPrompt } from "./prompt.js";
import { withRetry } from "../retry.js";
import type { VercelContext } from "../vercel.js";
import { checkRevert, shouldSuggestRevert, type RevertInfo } from "../revert.js";
import { makeTools, type ToolState } from "./tools.js";
import { adaptSystem, isClaudeCode, runClaudeCode, type ClaudeCodeEngine } from "./claude-code.js";
import { loadLessons } from "../learn.js";
import { loadPrTemplate, renderPr } from "../prtemplate.js";

export interface TriageResult {
  /** Set when an open issue already covers this error group. */
  skip: boolean;
  issueNumber?: number;
  issueUrl?: string;
  regression: boolean;
}

/** One issue per error group. Open issue = already handled. Closed issue seen again = regression. */
export async function triage(gh: GitHub, event: ErrorEvent, log: (m: string) => void = console.log): Promise<TriageResult> {
  const existing = await gh.findIssue(event.fingerprint);
  if (existing?.state === "open") {
    await gh.comment(existing.number, `Seen again at ${event.at} on \`${event.path}\` (commit ${event.sha?.slice(0, 7) ?? "?"}). Already investigated, skipping.`);
    log(`duplicate of #${existing.number}, skipping`);
    return { skip: true, issueNumber: existing.number, issueUrl: existing.html_url, regression: false };
  }
  if (existing?.state === "closed") {
    await gh.reopen(existing.number);
    await gh.comment(existing.number, `Regression: this error came back at ${event.at} (commit ${event.sha?.slice(0, 7) ?? "?"}). Re-investigating.`);
    return { skip: false, issueNumber: existing.number, issueUrl: existing.html_url, regression: true };
  }
  const issue = await gh.createIssue(issueTitle(event), issueBody(event));
  return { skip: false, issueNumber: issue.number, issueUrl: issue.html_url, regression: false };
}

export interface AnalyzeOptions {
  event: ErrorEvent;
  cwd: string;
  /** An AI SDK model (nightshift's own agent loop) or the claude-code engine. */
  model: LanguageModel | ClaudeCodeEngine;
  deployments?: Deployment[];
  maxSteps?: number;
  maxTokens?: number;
  /** Rebuild the live commit to map minified frames. Default on (env NIGHTSHIFT_SOURCEMAPS=0 turns it off). */
  sourceMaps?: boolean;
  /** The issue number, when this error was closed as fixed before and came back. */
  regressionOf?: number;
  /** Env var changes, deploys and runtime logs collected from Vercel by the triage job. */
  vercel?: VercelContext;
  /** Benchmark only: false skips the fix gate (any claimed fix is accepted). */
  gate?: boolean;
  log?: (msg: string) => void;
}

/** Everything the publish step needs. Serializable, so it can travel between jobs as an artifact. */
export interface Analysis {
  finding: Finding;
  gate?: GateResult;
  /** Full, untruncated `git diff --binary` of what the agent changed (empty if nothing). */
  patch: string;
  steps: number;
  tokens: number;
  usage?: { input: number; output: number; cachedInput: number };
  /** What the agent did, step by step (outputs truncated). For logs, debugging and demos. */
  trace: TraceEntry[];
  model?: string;
  durationMs?: number;
  /** Whether reverting the culprit is a real option (checked, not claimed). */
  revert?: RevertInfo;
  /** Outside-the-code hints that were given to the agent, strongest first. */
  signals?: string[];
}

export interface TraceEntry {
  step: number;
  text?: string;
  tool?: string;
  input?: unknown;
  output?: string;
}

export const MIN_CONFIDENCE_FOR_PR = 0.6;

/** Runs the agent and the fix gate. Needs no GitHub credentials, and must not be given any. */
export async function analyze(o: AnalyzeOptions): Promise<Analysis> {
  const log = o.log ?? ((m) => console.log(m));
  const { event, cwd } = o;

  // Prep work: timeline, live diff, where the frames live.
  const ctx = await buildContext(event, cwd, o.deployments ?? [], { sourceMaps: o.sourceMaps ?? process.env.NIGHTSHIFT_SOURCEMAPS !== "0", vercel: o.vercel });
  ctx.regressionOf = o.regressionOf;
  ctx.lessons = loadLessons(cwd, event.routePath ?? event.path, `${event.stack}\n${ctx.mappedTrace}\n${ctx.frameLocations}`);
  if (ctx.lessons) log(`lessons: ${ctx.lessons.split("\n- ").length} matching`);
  for (const n of ctx.notes) log(n);
  const base = (await exec("git rev-parse HEAD", { cwd })).out.trim();

  // The agent, with a step and token budget.
  const started = Date.now();
  const engine = o.model;
  const playbooks = loadPlaybooks(cwd, isClaudeCode(engine) ? ["CLAUDE.md"] : []);
  const run: AgentRun = isClaudeCode(engine)
    ? await runClaudeCode({
        cwd,
        engine,
        system: adaptSystem(SYSTEM),
        logs: o.vercel?.logs,
        prompt: (logsFile) => userPrompt(event, ctx, playbooks, logsFile ?? false, "Investigate, then report your conclusion."),
        log,
      })
    : await runLoop(o, engine, userPrompt(event, ctx, playbooks, !!o.vercel?.logs.length), log);
  const { trace, tokens, usage } = run;
  log(`agent finished: ${run.steps} steps, ${tokens} tokens`);

  // If the agent committed or switched branches, fold everything back into the working tree.
  if (/^[0-9a-f]{40}$/.test(base)) await exec(`git reset -q --soft ${base} && git reset -q`, { cwd });

  let finding: Finding = run.finding ?? {
    verdict: "unsure",
    title: `${event.name} on ${event.routePath ?? event.path}`,
    summary: run.error ? `The agent stopped without a conclusion: ${run.error}` : "Ran out of budget before reaching a conclusion.",
    rootCause: "unknown",
    evidence: [],
    confidence: 0,
  };

  // The gate: a fix that fails it becomes a diagnosis.
  let gate: GateResult | undefined;
  if (finding.verdict === "fix" && o.gate === false) {
    // benchmark only: "nightshift without the gate" takes the model's word for it
    gate = { ok: true, reasons: ["gate disabled"], changed: await changedFiles(cwd), diff: await fullDiff(cwd), proof: "" };
  } else if (finding.verdict === "fix") {
    gate = await checkFix(cwd);
    if (finding.confidence < MIN_CONFIDENCE_FOR_PR) {
      gate.reasons.push(`confidence ${finding.confidence} is below ${MIN_CONFIDENCE_FOR_PR}`);
      gate.ok = false;
    }
    if (!gate.ok) {
      log(`fix rejected by gate: ${gate.reasons.join("; ")}`);
      finding = { ...finding, verdict: "diagnosis" };
    }
  } else if ((await exec("git status --porcelain", { cwd })).out.trim()) {
    // agent left changes behind without claiming a fix: keep them only as a suggested patch
    gate = { ok: false, reasons: ["agent did not claim a fix"], changed: await changedFiles(cwd), diff: await fullDiff(cwd), proof: "" };
  }

  const model = run.model;
  const patch = rawPatch(cwd);
  const revert = finding.verdict === "not_code" ? undefined : await checkRevert(cwd, finding.culpritCommit, ctx.liveSha, ctx.previousLiveSha);
  const signals = [...ctx.signals].sort((a, b) => (a.strength === b.strength ? 0 : a.strength === "strong" ? -1 : 1)).map((s) => `${s.strength === "strong" ? "" : "(weak) "}${s.text}`);
  return { finding, gate, patch, steps: run.steps, tokens, usage, trace, model, durationMs: Date.now() - started, revert, signals };
}

/** What either engine hands back to analyze. */
export interface AgentRun {
  finding?: Finding;
  trace: TraceEntry[];
  steps: number;
  tokens: number;
  usage: { input: number; output: number; cachedInput: number };
  model?: string;
  error?: string;
}

/** The default engine: nightshift's own loop over the AI SDK, with the five tools. */
async function runLoop(o: AnalyzeOptions, model: LanguageModel, prompt: string, log: (m: string) => void): Promise<AgentRun> {
  const state: ToolState = { written: new Set(), errorAt: o.event.at };
  const maxTokens = o.maxTokens ?? 600_000;
  const overBudget: StopCondition<any> = ({ steps }) => steps.reduce((n, s) => n + (s.usage?.totalTokens ?? 0), 0) > maxTokens;
  const trace: TraceEntry[] = [];
  let stepNo = 0;
  const result = await generateText({
    model: withRetry(model, { log }),
    maxRetries: 1,
    onStepFinish: (step) => {
      const n = ++stepNo;
      if (step.text?.trim()) trace.push({ step: n, text: step.text.trim().slice(0, 2000) });
      for (const c of step.toolCalls) {
        const r = step.toolResults.find((x) => x.toolCallId === c.toolCallId);
        const out = r ? (typeof r.output === "string" ? r.output : JSON.stringify(r.output)) : undefined;
        trace.push({ step: n, tool: c.toolName, input: c.input, output: out?.slice(0, 3000) });
        log(`  [${n}] ${c.toolName} ${JSON.stringify(c.input).slice(0, 160)}`);
      }
    },
    system: SYSTEM,
    prompt,
    tools: makeTools(o.cwd, state, o.vercel?.logs),
    stopWhen: [hasToolCall("finish"), stepCountIs(o.maxSteps ?? 40), overBudget],
  });
  const sum = (f: (u: NonNullable<(typeof result.steps)[number]["usage"]>) => number | undefined) => result.steps.reduce((n, s) => n + (f(s.usage) ?? 0), 0);
  return {
    finding: state.finding,
    trace,
    steps: result.steps.length,
    tokens: sum((u) => u.totalTokens),
    usage: { input: sum((u) => u.inputTokens), output: sum((u) => u.outputTokens), cachedInput: sum((u) => u.cachedInputTokens) },
    model: typeof model === "string" ? model : model.modelId,
  };
}

export interface PublishOptions {
  event: ErrorEvent;
  analysis: Analysis;
  /** Clean checkout of the same commit the analysis ran on (or the analysis checkout itself). */
  cwd: string;
  github: GitHub;
  /** Client used to open the PR. Defaults to `github`. A PAT here makes the PR trigger CI. */
  prGithub?: GitHub;
  repo: string;
  /** Token used only to push the fix branch. Never given to the agent. */
  pushToken?: string;
  issueNumber?: number;
  issueUrl?: string;
  regression?: boolean;
  slackWebhook?: string;
  log?: (msg: string) => void;
}

/**
 * Opens the PR (if the gate passed) and reports. Runs no code from the repo:
 * it only applies the patch, commits and pushes.
 */
export async function publish(o: PublishOptions): Promise<{ prUrl?: string; finding: Finding }> {
  const log = o.log ?? ((m) => console.log(m));
  const { event, analysis } = o;
  let finding = analysis.finding;
  const gate = analysis.gate;

  let prUrl: string | undefined;
  if (finding.verdict === "fix" && gate?.ok && o.pushToken) {
    const branch = `nightshift/fix-${event.fingerprint}`;
    // read before the patch is applied, so a fix can't change its own PR text
    const pr = prText(loadPrTemplate(o.cwd), event, finding, gate, branch, o.issueNumber);
    const applied = await applyPatch(o.cwd, analysis.patch);
    const base = await o.github.defaultBranch();
    const commit = applied.ok
      ? await exec(
          `git checkout -q -B ${branch} && git add -A && git -c user.name="nightshift" -c user.email="nightshift@users.noreply.github.com" commit -q -m ${shq(`fix: ${finding.title}`)} && git push -q --force https://x-access-token:${o.pushToken}@github.com/${o.repo}.git HEAD:refs/heads/${branch}`,
          { cwd: o.cwd, env: { ...process.env } },
        )
      : applied;
    if (commit.code === 0) {
      prUrl = (await (o.prGithub ?? o.github).createPull(branch, base, pr.title, pr.body)).html_url;
    } else {
      log(`push failed: ${commit.out.replaceAll(o.pushToken, "***").slice(0, 500)}`);
      finding = { ...finding, verdict: "diagnosis" };
      gate.ok = false;
      gate.reasons.push(applied.ok ? "could not push the fix branch" : "could not apply the patch");
    }
  } else if (finding.verdict === "fix" && gate?.ok) {
    finding = { ...finding, verdict: "diagnosis" };
    gate.ok = false;
    gate.reasons.push("no token to push the fix branch");
  }

  const report = reportMarkdown(event, finding, gate, prUrl, !!o.regression, analysis);
  if (o.issueNumber) await o.github.comment(o.issueNumber, report);
  const commitSubject = await commitSubjectOf(o.cwd, finding.culpritCommit);
  await postSlack(o.slackWebhook, slackMessage({ event, finding, repo: o.repo, prUrl, issueUrl: o.issueUrl, regression: o.regression, commitSubject, revert: analysis.revert, signals: analysis.signals }));
  log(report);
  return { prUrl, finding };
}

export interface InvestigateOptions extends AnalyzeOptions {
  repo?: string;
  github?: GitHub;
  pushToken?: string;
  slackWebhook?: string;
  /** Don't create issues, branches, PRs or Slack posts. Just print. */
  dryRun?: boolean;
}

export interface InvestigateResult {
  skipped?: "duplicate";
  finding?: Finding;
  gate?: GateResult;
  prUrl?: string;
  issueUrl?: string;
  regression?: boolean;
  steps: number;
  tokens: number;
  analysis?: Analysis;
}

/**
 * All phases in one process. For local runs (`nightshift run`) and tests.
 * In GitHub Actions the phases run as separate jobs so the agent never shares a
 * machine with a write token (see templates/nightshift.yml).
 */
export async function investigate(o: InvestigateOptions): Promise<InvestigateResult> {
  const log = o.log ?? ((m) => console.log(m));
  const gh = o.dryRun ? undefined : o.github;

  let t: TriageResult = { skip: false, regression: false };
  if (gh) {
    t = await triage(gh, o.event, log);
    if (t.skip) return { skipped: "duplicate", issueUrl: t.issueUrl, steps: 0, tokens: 0 };
  }

  const deployments = o.deployments ?? (gh ? await gh.deployments() : []);
  const analysis = await analyze({ ...o, deployments, regressionOf: t.regression ? t.issueNumber : o.regressionOf, log });

  if (!gh || !o.repo) {
    log(reportMarkdown(o.event, analysis.finding, analysis.gate, undefined, t.regression, analysis));
    return { finding: analysis.finding, gate: analysis.gate, regression: t.regression, steps: analysis.steps, tokens: analysis.tokens, analysis };
  }

  const { prUrl, finding } = await publish({
    event: o.event,
    analysis,
    cwd: o.cwd,
    github: gh,
    repo: o.repo,
    pushToken: o.pushToken,
    issueNumber: t.issueNumber,
    issueUrl: t.issueUrl,
    regression: t.regression,
    slackWebhook: o.slackWebhook,
    log,
  });
  return { finding, gate: analysis.gate, prUrl, issueUrl: t.issueUrl, regression: t.regression, steps: analysis.steps, tokens: analysis.tokens, analysis };
}

/** Untruncated diff of everything changed vs HEAD, including new files. */
function rawPatch(cwd: string): string {
  try {
    execFileSync("git", ["add", "-A", "-N", "."], { cwd, stdio: "ignore" });
    return execFileSync("git", ["diff", "--binary"], { cwd, maxBuffer: 50 * 1024 * 1024 }).toString();
  } catch {
    return "";
  }
}

/** Applies the patch unless the working tree already holds the changes (single-process mode). */
async function applyPatch(cwd: string, patch: string): Promise<{ ok: boolean; code: number; out: string }> {
  if ((await exec("git status --porcelain", { cwd })).out.trim()) return { ok: true, code: 0, out: "" };
  if (!patch.trim()) return { ok: false, code: 1, out: "empty patch" };
  // re-checked here: analysis.json comes from the job that ran the agent, so it is not trusted
  const touched = [...patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].flatMap((m) => [m[1], m[2]]);
  const bad = touched.filter((f) => FORBIDDEN_PATH.test(f));
  if (bad.length) return { ok: false, code: 1, out: `patch touches forbidden paths: ${bad.join(", ")}` };
  const dir = mkdtempSync(join(tmpdir(), "nightshift-"));
  const file = join(dir, "fix.patch");
  writeFileSync(file, patch);
  const r = await exec(`git apply --whitespace=nowarn ${shq(file)}`, { cwd });
  return { ok: r.code === 0, code: r.code, out: r.out };
}

/**
 * .nightshift/playbooks/*.md, plus the rule files teams already keep for coding agents.
 * Claude Code reads CLAUDE.md itself, so it is skipped for that engine.
 */
export function loadPlaybooks(cwd: string, skip: string[] = []): string {
  const dir = join(cwd, ".nightshift", "playbooks");
  const playbooks = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(".md"))
        .map((f) => `## ${f}\n${readFileSync(join(dir, f), "utf8")}`)
    : [];
  const rules = ["AGENTS.md", "CLAUDE.md", ".cursorrules"]
    .filter((f) => !skip.includes(f) && existsSync(join(cwd, f)))
    .map((f) => `## ${f}\n${readFileSync(join(cwd, f), "utf8").slice(0, 4000)}`);
  return [...playbooks, ...rules].join("\n\n").slice(0, 12000);
}

function shq(s: string) {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function issueTitle(e: ErrorEvent) {
  return `[nightshift] ${e.name} on ${e.routePath ?? e.path}: ${e.message.slice(0, 80)}`;
}

function issueBody(e: ErrorEvent) {
  return `${GitHub.marker(e.fingerprint)}
**${e.name}: ${e.message}**

- route: \`${e.method} ${e.routePath ?? e.path}\`
- first seen: ${e.at}
- live commit: ${e.sha ?? "unknown"}
- environment: ${e.env ?? "unknown"}

\`\`\`
${e.stack}
\`\`\`

nightshift is looking into this. Close the issue once it's fixed. If the error comes back, it will be reopened.`;
}

const VERDICT_LABEL: Record<Finding["verdict"], string> = {
  fix: "✅ Fixed (PR opened)",
  diagnosis: "🔎 Root cause found (no PR)",
  not_code: "⚙️ Not a code bug",
  unsure: "🤷 Not sure",
};

function reportMarkdown(e: ErrorEvent, f: Finding, gate: GateResult | undefined, prUrl: string | undefined, regression: boolean, a?: Pick<Analysis, "revert" | "signals">) {
  const label = f.verdict === "fix" && !prUrl ? "✅ Fix verified (PR not opened)" : VERDICT_LABEL[f.verdict];
  const parts = [
    `## ${label}: ${f.title}`,
    regression ? "_This is a regression: the same error was seen and closed before._\n" : "",
    f.summary,
    `\n**Root cause:** ${f.rootCause}`,
    f.culpritCommit ? `**Culprit commit:** ${f.culpritCommit}` : "",
    shouldSuggestRevert(a?.revert, f.suggestRevert) ? `**Suggestion:** revert ${a!.revert!.sha.slice(0, 7)} first (\`git revert ${a!.revert!.sha.slice(0, 7)}\` applies cleanly${a!.revert!.previousDeploySha ? `, or roll back to deploy ${a!.revert!.previousDeploySha.slice(0, 7)}` : ""}), then fix forward.` : "",
    a?.signals?.length ? `\n**Signals outside the code**\n${a.signals.map((x) => `- ${x}`).join("\n")}` : "",
    `**Confidence:** ${Math.round(f.confidence * 100)}%`,
    f.evidence.length ? `\n**Evidence**\n${f.evidence.map((x) => `- ${x}`).join("\n")}` : "",
    prUrl ? `\n**PR:** ${prUrl}` : "",
    gate && !gate.ok && gate.reasons.length ? `\n**Why no PR:** ${gate.reasons.join("; ")}` : "",
    gate && !gate.ok && gate.diff ? `\n<details><summary>Suggested patch (not verified)</summary>\n\n\`\`\`diff\n${gate.diff.slice(0, 15000)}\n\`\`\`\n</details>` : "",
  ];
  return parts.filter(Boolean).join("\n");
}

/** The PR title and body: the repo's .nightshift/pr.md if it has one, else nightshift's default. */
export function prText(template: string | undefined, e: ErrorEvent, f: Finding, gate: GateResult, branch: string, issue?: number) {
  const title = `fix: ${f.title}`;
  if (!template) return { title, body: prBody(e, f, gate, issue) };
  return renderPr(
    template,
    {
      title: f.title,
      summary: f.summary,
      root_cause: f.rootCause,
      culprit: f.culpritCommit ?? "",
      error: `${e.name}: ${e.message}`,
      route: `${e.method} ${e.routePath ?? e.path}`,
      first_seen: e.at,
      confidence: `${Math.round(f.confidence * 100)}%`,
      test_run: gate.proof,
      evidence: f.evidence.map((x) => `- ${x}`).join("\n"),
      issue: issue ? `#${issue}` : "",
      branch,
    },
    title,
    issue,
  );
}

function prBody(e: ErrorEvent, f: Finding, gate: GateResult, issue?: number) {
  return `${f.summary}

**Root cause:** ${f.rootCause}
${f.culpritCommit ? `**Introduced in:** ${f.culpritCommit}\n` : ""}**Error:** \`${e.name}: ${e.message}\` on \`${e.method} ${e.routePath ?? e.path}\`, first seen ${e.at}
**Confidence:** ${Math.round(f.confidence * 100)}%

**Test run** (by nightshift, without and with the fix)
\`\`\`
${gate.proof}
\`\`\`

**Evidence**
${f.evidence.map((x) => `- ${x}`).join("\n")}

${issue ? `Fixes #${issue}` : ""}

_Opened by nightshift. Review before merging: passing tests don't mean the fix is right._`;
}

/** Subject of the culprit commit, for the Slack message. The sha comes from the model, so it is checked first. */
export async function commitSubjectOf(cwd: string, sha?: string): Promise<string | undefined> {
  if (!sha || !/^[0-9a-f]{7,40}$/.test(sha)) return undefined;
  const r = await exec(`git log -1 --format=%s ${sha}`, { cwd, env: { ...process.env } });
  return r.code === 0 ? r.out.trim().split("\n")[0] || undefined : undefined;
}
