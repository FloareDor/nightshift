#!/usr/bin/env node
/**
 * nightshift init                      add the workflow to this repo
 * nightshift triage                    (Action job 1) dedupe via issues, collect deploys
 * nightshift investigate --out DIR     (Action job 2) agent + gate, no GitHub credentials
 * nightshift publish --in DIR          (Action job 3) PR + issue comment + Slack, runs no repo code
 * nightshift run --event FILE          all of the above in one process (local runs, --dry-run)
 * nightshift slack --in DIR [--post]   preview the Slack message for a saved run, or post it
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { analyze, commitSubjectOf, investigate, publish, triage, type Analysis } from "./agent/investigate.js";
import { postSlack, slackMessage } from "./slack.js";
import { parseDeployments, readEventFile } from "./event.js";
import { GitHub } from "./github.js";
import { resolveModel } from "./model.js";
import { fetchVercelContext, parseVercelContext, type VercelContext } from "./vercel.js";

const HELP = `nightshift: on-call agent for Next.js

Usage:
  nightshift init [--force]
  nightshift triage
  nightshift investigate [--out DIR] [--context DIR]
  nightshift publish [--in DIR]
  nightshift run [--event FILE] [--dry-run] [--out DIR] [--vercel FILE]
  nightshift slack [--in DIR] [--event FILE] [--post]   preview (or post) the Slack message for a saved run

Common options:
  --event FILE   event JSON (default: $GITHUB_EVENT_PATH). A GitHub repository_dispatch
                 event (client_payload.e) or a bare nightshift error event.
  --cwd DIR      repository checkout (default: current directory)

Environment:
  GITHUB_REPOSITORY, GITHUB_TOKEN   repo and token (triage, publish, run)
  NIGHTSHIFT_PR_TOKEN               optional PAT for pushing the fix branch and opening the PR
                                    (PRs opened with GITHUB_TOKEN don't trigger CI)
  NIGHTSHIFT_SLACK_WEBHOOK          optional Slack incoming webhook
  NIGHTSHIFT_MODEL                  e.g. anthropic:claude-sonnet-5-5 (default) or openai:<model>
  NIGHTSHIFT_TEST_CMD               override the detected test command
  VERCEL_TOKEN, VERCEL_PROJECT_ID   optional (triage, run): env var changes, deploys and runtime logs
  VERCEL_TEAM_ID                    for team projects. The token stays in the triage job; the agent
                                    only gets key names, timestamps and redacted log lines.
  NIGHTSHIFT_SOURCEMAPS=0           don't rebuild the live commit to map minified stack traces
  NIGHTSHIFT_DEPLOYMENTS            deployments JSON from the triage job (investigate)
  NIGHTSHIFT_ISSUE, NIGHTSHIFT_ISSUE_URL, NIGHTSHIFT_REGRESSION   from the triage job (publish)
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    event: { type: "string" },
    cwd: { type: "string" },
    out: { type: "string" },
    in: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    "max-steps": { type: "string" },
    force: { type: "boolean", default: false },
    post: { type: "boolean", default: false },
    context: { type: "string" },
    vercel: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});

const env = process.env;
const cwd = resolve(values.cwd ?? env.GITHUB_WORKSPACE ?? process.cwd());
const resultDir = (dir?: string) => resolve(dir ?? join(env.RUNNER_TEMP ?? cwd, "nightshift-result"));

function need(name: string): string {
  const v = env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

const contextDir = (dir?: string) => resolve(dir ?? join(env.RUNNER_TEMP ?? cwd, "nightshift-context"));

/** Vercel data: fetched now if we hold a token (triage, local run), else read from a file. */
async function vercelContext(e: ReturnType<typeof event>, file?: string): Promise<VercelContext | undefined> {
  if (file) {
    if (!existsSync(file)) return undefined;
    return parseVercelContext(readFileSync(file, "utf8"));
  }
  if (!env.VERCEL_TOKEN || !env.VERCEL_PROJECT_ID) return undefined;
  const v = await fetchVercelContext(e, { token: env.VERCEL_TOKEN, project: env.VERCEL_PROJECT_ID, team: env.VERCEL_TEAM_ID || undefined });
  console.log(`vercel: ${v.deployments.length} deploys, ${v.env.length} env vars, ${v.logs.length} log lines${v.problems.length ? ` (${v.problems.join("; ")})` : ""}`);
  return v;
}

function event() {
  const path = values.event ?? env.GITHUB_EVENT_PATH;
  if (!path) throw new Error("no event: pass --event FILE or set GITHUB_EVENT_PATH");
  return readEventFile(path);
}

/** Step outputs for the workflow (no-op outside GitHub Actions). */
function output(key: string, value: string) {
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${key}=${value.replace(/\r?\n/g, " ")}\n`);
}

async function main() {
  const cmd = positionals[0];
  if (!cmd || values.help) {
    console.log(HELP);
    return;
  }

  switch (cmd) {
    case "init":
      return init();

    case "triage": {
      const e = event();
      const gh = new GitHub(need("GITHUB_REPOSITORY"), need("GITHUB_TOKEN"));
      const t = await triage(gh, e);
      const deployments = (await gh.deployments()).map((d) => ({ sha: d.sha, environment: d.environment, created_at: d.created_at }));
      output("skip", String(t.skip));
      output("issue", String(t.issueNumber ?? ""));
      output("issue_url", t.issueUrl ?? "");
      output("regression", String(t.regression));
      output("deployments", JSON.stringify(deployments));
      if (!t.skip) {
        const v = await vercelContext(e);
        if (v) {
          const dir = contextDir(values.context);
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, "vercel.json"), JSON.stringify(v, null, 2));
          output("has_context", "true");
        }
      }
      console.log(t.skip ? `skipping: already tracked in ${t.issueUrl}` : `tracking in ${t.issueUrl}${t.regression ? " (regression)" : ""}`);
      return;
    }

    case "investigate": {
      const e = event();
      const analysis = await analyze({
        event: e,
        cwd,
        model: resolveModel(),
        deployments: parseDeployments(env.NIGHTSHIFT_DEPLOYMENTS),
        vercel: await vercelContext(e, join(contextDir(values.context), "vercel.json")),
        maxSteps: values["max-steps"] ? Number(values["max-steps"]) : undefined,
      });
      const dir = resultDir(values.out);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "analysis.json"), JSON.stringify({ ...analysis, patch: undefined }, null, 2));
      writeFileSync(join(dir, "fix.patch"), analysis.patch);
      console.log(`verdict: ${analysis.finding.verdict} (${Math.round(analysis.finding.confidence * 100)}%), gate: ${analysis.gate ? (analysis.gate.ok ? "passed" : analysis.gate.reasons.join("; ")) : "n/a"}`);
      console.log(`wrote ${dir}`);
      return;
    }

    case "publish": {
      const e = event();
      const repo = need("GITHUB_REPOSITORY");
      const gh = new GitHub(repo, need("GITHUB_TOKEN"));
      const dir = resultDir(values.in);
      const issueNumber = env.NIGHTSHIFT_ISSUE ? Number(env.NIGHTSHIFT_ISSUE) : undefined;
      let analysis: Analysis;
      if (existsSync(join(dir, "analysis.json"))) {
        analysis = { ...JSON.parse(readFileSync(join(dir, "analysis.json"), "utf8")), patch: existsSync(join(dir, "fix.patch")) ? readFileSync(join(dir, "fix.patch"), "utf8") : "" };
      } else {
        // the investigate job crashed or timed out: still tell people
        analysis = {
          finding: { verdict: "unsure", title: `${e.name} on ${e.routePath ?? e.path}`, summary: "The investigation job failed before reaching a conclusion. Check the workflow logs.", rootCause: "unknown", evidence: [], confidence: 0 },
          patch: "",
          steps: 0,
          tokens: 0,
          trace: [],
        };
      }
      const { prUrl } = await publish({
        event: e,
        analysis,
        cwd,
        github: gh,
        prGithub: env.NIGHTSHIFT_PR_TOKEN ? new GitHub(repo, env.NIGHTSHIFT_PR_TOKEN) : undefined,
        repo,
        pushToken: env.NIGHTSHIFT_PR_TOKEN || env.GITHUB_TOKEN,
        issueNumber: issueNumber && Number.isInteger(issueNumber) ? issueNumber : undefined,
        issueUrl: env.NIGHTSHIFT_ISSUE_URL || undefined,
        regression: env.NIGHTSHIFT_REGRESSION === "true",
        slackWebhook: env.NIGHTSHIFT_SLACK_WEBHOOK,
      });
      output("pr_url", prUrl ?? "");
      return;
    }

    case "run": {
      const e = event();
      const dryRun = values["dry-run"] || !env.GITHUB_TOKEN || !env.GITHUB_REPOSITORY;
      if (dryRun) console.log("dry run: no issues, PRs or Slack posts");
      const repo = env.GITHUB_REPOSITORY;
      const r = await investigate({
        event: e,
        cwd,
        model: resolveModel(),
        dryRun,
        repo,
        github: !dryRun && repo ? new GitHub(repo, env.GITHUB_TOKEN!) : undefined,
        pushToken: env.NIGHTSHIFT_PR_TOKEN || env.GITHUB_TOKEN,
        slackWebhook: env.NIGHTSHIFT_SLACK_WEBHOOK,
        vercel: await vercelContext(e, values.vercel ? resolve(values.vercel) : undefined),
        maxSteps: values["max-steps"] ? Number(values["max-steps"]) : undefined,
      });
      if (values.out && r.analysis) {
        const dir = resolve(values.out);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "analysis.json"), JSON.stringify({ ...r.analysis, patch: undefined }, null, 2));
        writeFileSync(join(dir, "fix.patch"), r.analysis.patch);
        const msg = slackMessage({ event: e, finding: r.finding ?? r.analysis.finding, repo, prUrl: r.prUrl, commitSubject: await commitSubjectOf(cwd, r.analysis.finding.culpritCommit) });
        writeFileSync(join(dir, "slack.json"), JSON.stringify(msg, null, 2));
        console.log(`wrote ${dir}`);
      }
      console.log(`\n${r.skipped ? "skipped (duplicate)" : `verdict: ${r.finding?.verdict}`} · ${r.steps} steps · ${r.tokens} tokens${r.prUrl ? ` · ${r.prUrl}` : ""}`);
      return;
    }

    case "slack": {
      // Preview the message for a saved run (analysis.json from --out), or send it to NIGHTSHIFT_SLACK_WEBHOOK with --post.
      const e = event();
      const dir = resultDir(values.in);
      const analysis = JSON.parse(readFileSync(join(dir, "analysis.json"), "utf8")) as Analysis;
      const msg = slackMessage({
        event: e,
        finding: analysis.finding,
        repo: env.GITHUB_REPOSITORY,
        prUrl: env.NIGHTSHIFT_PR_URL,
        issueUrl: env.NIGHTSHIFT_ISSUE_URL,
        commitSubject: await commitSubjectOf(cwd, analysis.finding.culpritCommit),
      });
      console.log(JSON.stringify(msg, null, 2));
      console.log(`\nsee it rendered: https://app.slack.com/block-kit-builder/#${encodeURIComponent(JSON.stringify({ blocks: msg.blocks }))}`);
      if (values.post) {
        if (!env.NIGHTSHIFT_SLACK_WEBHOOK) throw new Error("--post needs NIGHTSHIFT_SLACK_WEBHOOK");
        await postSlack(env.NIGHTSHIFT_SLACK_WEBHOOK, msg);
        console.log("posted");
      }
      return;
    }

    default:
      console.error(`unknown command "${cmd}"\n`);
      console.log(HELP);
      process.exitCode = 2;
  }
}

function init() {
  const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
  const template = readFileSync(join(pkgRoot, "templates", "nightshift.yml"), "utf8");
  const target = join(cwd, ".github", "workflows", "nightshift.yml");
  if (existsSync(target) && !values.force) {
    console.log(`${target} already exists (use --force to overwrite)`);
  } else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, template);
    console.log(`wrote ${target}`);
  }

  const hasInstrumentation = ["instrumentation.ts", "instrumentation.js", "src/instrumentation.ts", "src/instrumentation.js"].some((f) => existsSync(join(cwd, f)));
  console.log(`
Next steps:

1. ${hasInstrumentation ? "Add to your instrumentation file" : "Create instrumentation.ts (next to app/ or in src/)"}:

     import { nightshift } from "nightshift/next";
     export const onRequestError = nightshift();

2. In your hosting env (e.g. Vercel project settings) set
     NIGHTSHIFT_GITHUB_TOKEN = fine-grained PAT, this repo only, "Contents: read and write"
   (it is only used to send repository_dispatch events).
   On Vercel the repo is detected automatically; elsewhere also set NIGHTSHIFT_REPO=owner/repo.

3. In GitHub repo settings:
     - Secrets: ANTHROPIC_API_KEY (or OPENAI_API_KEY and variable NIGHTSHIFT_MODEL=openai:<model>)
     - Optional secrets: NIGHTSHIFT_SLACK_WEBHOOK, NIGHTSHIFT_PR_TOKEN (so fix PRs trigger CI)
     - Actions > General > "Allow GitHub Actions to create and approve pull requests": on
`);
}

main().catch((err) => {
  console.error(`nightshift: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
