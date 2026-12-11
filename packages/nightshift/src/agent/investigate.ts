import { generateText, hasToolCall, stepCountIs, type LanguageModel, type StopCondition } from "ai";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { exec } from "../exec.js";
import { checkFix, type GateResult } from "../gate.js";
import { GitHub } from "../github.js";
import { postSlack } from "../slack.js";
import type { ErrorEvent, Finding } from "../types.js";
import { buildContext } from "./context.js";
import { SYSTEM, userPrompt } from "./prompt.js";
import { makeTools, type ToolState } from "./tools.js";

export interface InvestigateOptions {
  event: ErrorEvent;
  cwd: string;
  model: LanguageModel;
  repo?: string;
  github?: GitHub;
  /** Token used only by nightshift itself to push the fix branch (never given to the agent). */
  pushToken?: string;
  slackWebhook?: string;
  maxSteps?: number;
  maxTokens?: number;
  /** Don't create issues, branches, PRs or Slack posts. Just print. */
  dryRun?: boolean;
  log?: (msg: string) => void;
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
}

const MIN_CONFIDENCE_FOR_PR = 0.6;

export async function investigate(o: InvestigateOptions): Promise<InvestigateResult> {
  const log = o.log ?? ((m) => console.log(m));
  const { event, cwd } = o;
  const gh = o.dryRun ? undefined : o.github;

  // 1. Dedupe: one issue per error group. Open issue = already handled, just note it.
  let issueNumber: number | undefined;
  let issueUrl: string | undefined;
  let regression = false;
  if (gh) {
    const existing = await gh.findIssue(event.fingerprint);
    if (existing?.state === "open") {
      await gh.comment(existing.number, `Seen again at ${event.at} on \`${event.path}\` (commit ${event.sha?.slice(0, 7) ?? "?"}). Already investigated, skipping.`);
      log(`duplicate of #${existing.number}, skipping`);
      return { skipped: "duplicate", issueUrl: existing.html_url, steps: 0, tokens: 0 };
    }
    if (existing?.state === "closed") {
      regression = true;
      await gh.reopen(existing.number);
      await gh.comment(existing.number, `Regression: this error came back at ${event.at} (commit ${event.sha?.slice(0, 7) ?? "?"}). Re-investigating.`);
      issueNumber = existing.number;
      issueUrl = existing.html_url;
    } else {
      const issue = await gh.createIssue(issueTitle(event), issueBody(event));
      issueNumber = issue.number;
      issueUrl = issue.html_url;
    }
  }

  // 2. Prep work: timeline, live diff, where the frames live.
  const deployments = gh ? await gh.deployments() : [];
  const ctx = await buildContext(event, cwd, deployments);

  // 3. The agent: free to look, free to reason. Budget-capped.
  const state: ToolState = { written: new Set() };
  const maxTokens = o.maxTokens ?? 600_000;
  const overBudget: StopCondition<any> = ({ steps }) => steps.reduce((n, s) => n + (s.usage?.totalTokens ?? 0), 0) > maxTokens;

  const result = await generateText({
    model: o.model,
    system: SYSTEM,
    prompt: userPrompt(event, ctx, loadPlaybooks(cwd)),
    tools: makeTools(cwd, state),
    stopWhen: [hasToolCall("finish"), stepCountIs(o.maxSteps ?? 40), overBudget],
  });
  const tokens = result.steps.reduce((n, s) => n + (s.usage?.totalTokens ?? 0), 0);
  log(`agent finished: ${result.steps.length} steps, ${tokens} tokens`);

  let finding: Finding = state.finding ?? {
    verdict: "unsure",
    title: `${event.name} on ${event.routePath ?? event.path}`,
    summary: "Ran out of budget before reaching a conclusion.",
    rootCause: "unknown",
    evidence: [],
    confidence: 0,
  };

  // 4. The gate. A "fix" has to prove itself or it becomes a diagnosis.
  let gate: GateResult | undefined;
  if (finding.verdict === "fix") {
    gate = await checkFix(cwd);
    if (finding.confidence < MIN_CONFIDENCE_FOR_PR) gate.reasons.push(`confidence ${finding.confidence} is below ${MIN_CONFIDENCE_FOR_PR}`), (gate.ok = false);
    if (!gate.ok) {
      log(`fix rejected by gate: ${gate.reasons.join("; ")}`);
      finding = { ...finding, verdict: "diagnosis" };
    }
  } else if ((await exec("git status --porcelain", { cwd })).out.trim()) {
    // agent left changes behind without claiming a fix: keep them only as a suggested patch
    gate = { ok: false, reasons: ["agent did not claim a fix"], changed: [], diff: (await exec("git add -A -N . && git diff", { cwd, maxOut: 20000 })).out, proof: "" };
  }

  // 5. Ship it.
  let prUrl: string | undefined;
  if (finding.verdict === "fix" && gate?.ok && gh && o.repo && o.pushToken) {
    const branch = `nightshift/fix-${event.fingerprint}`;
    const base = await gh.defaultBranch();
    const commit = await exec(
      `git checkout -B ${branch} && git add -A && git -c user.name="nightshift" -c user.email="nightshift@users.noreply.github.com" commit -m ${shq(`fix: ${finding.title}`)} && git push --force https://x-access-token:${o.pushToken}@github.com/${o.repo}.git HEAD:refs/heads/${branch}`,
      { cwd, env: { ...process.env } },
    );
    if (commit.code === 0) {
      const pr = await gh.createPull(branch, base, `fix: ${finding.title}`, prBody(event, finding, gate, issueNumber));
      prUrl = pr.html_url;
    } else {
      log(`push failed: ${commit.out.replaceAll(o.pushToken, "***").slice(0, 500)}`);
      finding = { ...finding, verdict: "diagnosis" };
      gate.reasons.push("could not push the fix branch");
    }
  }

  // 6. Report.
  const report = reportMarkdown(event, finding, gate, prUrl, regression);
  if (gh && issueNumber) await gh.comment(issueNumber, report);
  if (!o.dryRun) await postSlack(o.slackWebhook, slackText(event, finding, prUrl, issueUrl, regression));
  log(report);

  return { finding, gate, prUrl, issueUrl, regression, steps: result.steps.length, tokens };
}

function loadPlaybooks(cwd: string): string {
  const dir = join(cwd, ".nightshift", "playbooks");
  if (!existsSync(dir)) return "";
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => `## ${f}\n${readFileSync(join(dir, f), "utf8")}`)
    .join("\n\n")
    .slice(0, 8000);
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

Nightshift is investigating. Close this issue when it's fixed; if the error comes back it will be reopened as a regression.`;
}

const VERDICT_LABEL: Record<Finding["verdict"], string> = {
  fix: "✅ Fixed (PR opened)",
  diagnosis: "🔎 Root cause found (no PR)",
  not_code: "⚙️ Not a code bug",
  unsure: "🤷 Not sure",
};

function reportMarkdown(e: ErrorEvent, f: Finding, gate: GateResult | undefined, prUrl: string | undefined, regression: boolean) {
  const parts = [
    `## ${VERDICT_LABEL[f.verdict]}: ${f.title}`,
    regression ? "_This is a regression: the same error was seen and closed before._\n" : "",
    f.summary,
    `\n**Root cause:** ${f.rootCause}`,
    f.culpritCommit ? `**Culprit commit:** ${f.culpritCommit}` : "",
    f.suggestRevert ? `**Suggestion:** revert ${f.culpritCommit ?? "the last deploy"} first, then fix forward.` : "",
    `**Confidence:** ${Math.round(f.confidence * 100)}%`,
    f.evidence.length ? `\n**Evidence**\n${f.evidence.map((x) => `- ${x}`).join("\n")}` : "",
    prUrl ? `\n**PR:** ${prUrl}` : "",
    gate && !gate.ok && gate.reasons.length ? `\n**Why no PR:** ${gate.reasons.join("; ")}` : "",
    gate && !gate.ok && gate.diff ? `\n<details><summary>Suggested patch (not verified)</summary>\n\n\`\`\`diff\n${gate.diff.slice(0, 15000)}\n\`\`\`\n</details>` : "",
  ];
  return parts.filter(Boolean).join("\n");
}

function prBody(e: ErrorEvent, f: Finding, gate: GateResult, issue?: number) {
  return `${f.summary}

**Root cause:** ${f.rootCause}
${f.culpritCommit ? `**Introduced in:** ${f.culpritCommit}\n` : ""}**Error:** \`${e.name}: ${e.message}\` on \`${e.method} ${e.routePath ?? e.path}\`, first seen ${e.at}
**Confidence:** ${Math.round(f.confidence * 100)}%

**Proof** (checked by nightshift, not just claimed by the model)
\`\`\`
${gate.proof}
\`\`\`

**Evidence**
${f.evidence.map((x) => `- ${x}`).join("\n")}

${issue ? `Fixes #${issue}` : ""}

_Opened by nightshift. Please review before merging: passing tests does not guarantee the fix is right._`;
}

function slackText(e: ErrorEvent, f: Finding, prUrl?: string, issueUrl?: string, regression?: boolean) {
  const when = new Date(e.at).toISOString().slice(11, 16) + " UTC";
  return [
    `${f.verdict === "fix" ? "🟢" : f.verdict === "not_code" ? "⚙️" : "🔴"} *${f.title}*${regression ? " (regression)" : ""}`,
    `\`${e.name}\` on \`${e.method} ${e.routePath ?? e.path}\` · first seen ${when}${e.sha ? ` · live commit \`${e.sha.slice(0, 7)}\`` : ""}`,
    f.summary,
    f.culpritCommit ? `Caused by \`${f.culpritCommit.slice(0, 7)}\`${f.suggestRevert ? " · consider reverting it" : ""}` : "",
    prUrl ? `✅ Fix PR (regression test fails before, passes after): ${prUrl}` : `${VERDICT_LABEL[f.verdict]} · confidence ${Math.round(f.confidence * 100)}%`,
    issueUrl ? `Details: ${issueUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
