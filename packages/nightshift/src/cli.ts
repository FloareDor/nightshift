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
import { type Analysis, analyze, investigate, triage } from "./agent/investigate.js";
import { parseDeployments, readEventFile } from "./event.js";
import { GitHub } from "./github.js";
import { init, terminalIO } from "./init.js";
import {
  draftLesson,
  type Lesson,
  lessonMarkdown,
  type Outcome,
  outcomeFromIssue,
  outcomeFromPull,
  publishLesson,
} from "./learn.js";
import { missingKey, resolveEngine } from "./model.js";
import { commitSubjectOf, publish } from "./publish.js";
import { postSlack, slackMessage } from "./slack.js";
import { fetchVercelContext, parseVercelContext, type VercelContext } from "./vercel.js";

const HELP = `nightshift: a small debugging agent for Next.js

Usage:
  nightshift init [--yes] [--app DIR] [--force] [--skip-install]   set up this repo (Next.js app, workflow, secrets)
  nightshift triage
  nightshift investigate [--out DIR] [--context DIR]
  nightshift publish [--in DIR]
  nightshift run [--event FILE] [--dry-run] [--out DIR] [--vercel FILE]
  nightshift slack [--in DIR] [--event FILE] [--post]   preview (or post) the Slack message for a saved run
  nightshift learn [--pr N | --issue N]                 draft a lesson from a closed nightshift PR or issue
  nightshift learn-publish                              add the lesson in NIGHTSHIFT_LESSON to .nightshift/lessons.md (via a PR)
  nightshift bench capture|run|report [--incidents DIR] [--only IDS] [--setup full,nogate,plain] [--out DIR]

Common options:
  --event FILE   event JSON (default: $GITHUB_EVENT_PATH). A GitHub repository_dispatch
                 event (client_payload.e) or a bare nightshift error event.
  --cwd DIR      repository checkout (default: current directory)

Environment:
  GITHUB_REPOSITORY, GITHUB_TOKEN   repo and token (triage, publish, run)
  NIGHTSHIFT_PR_TOKEN               optional PAT for pushing the fix branch and opening the PR
                                    (PRs opened with GITHUB_TOKEN don't trigger CI)
  NIGHTSHIFT_SLACK_WEBHOOK          optional Slack incoming webhook
  NIGHTSHIFT_MODEL                  e.g. anthropic:claude-sonnet-5-5 (default), openai:<model>,
                                    gateway:<provider>/<model>, or claude-code[:<model>]
  CLAUDE_CODE_OAUTH_TOKEN           your Claude plan, from \`claude setup-token\` (claude-code engine)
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
    yes: { type: "boolean", short: "y", default: false },
    app: { type: "string" },
    "skip-install": { type: "boolean", default: false },
    post: { type: "boolean", default: false },
    context: { type: "string" },
    incidents: { type: "string" },
    only: { type: "string" },
    setup: { type: "string" },
    work: { type: "string" },
    vercel: { type: "string" },
    pr: { type: "string" },
    issue: { type: "string" },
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
  const v = await fetchVercelContext(e, {
    token: env.VERCEL_TOKEN,
    project: env.VERCEL_PROJECT_ID,
    team: env.VERCEL_TEAM_ID || undefined,
  });
  console.log(
    `vercel: ${v.deployments.length} deploys, ${v.env.length} env vars, ${v.logs.length} log lines${v.problems.length ? ` (${v.problems.join("; ")})` : ""}`,
  );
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
      return runInit();

    case "triage": {
      const e = event();
      const gh = new GitHub(need("GITHUB_REPOSITORY"), need("GITHUB_TOKEN"));
      const t = await triage(gh, e);
      const deployments = (await gh.deployments()).map((d) => ({
        sha: d.sha,
        environment: d.environment,
        created_at: d.created_at,
      }));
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
      console.log(
        t.skip
          ? `skipping: already tracked in ${t.issueUrl}`
          : `tracking in ${t.issueUrl}${t.regression ? " (regression)" : ""}`,
      );
      return;
    }

    case "investigate": {
      const e = event();
      const noKey = env.GITHUB_ACTIONS === "true" ? missingKey() : undefined;
      if (noKey) {
        // still write a result, so the publish job puts the reason on the issue (and in Slack)
        const dir = resultDir(values.out);
        mkdirSync(dir, { recursive: true });
        const finding = {
          verdict: "unsure",
          title: `${e.name} on ${e.routePath ?? e.path}`,
          summary: noKey,
          why: "nightshift has no model key yet, so it could not investigate.",
          rootCause: "not investigated",
          evidence: [],
          confidence: 0,
        };
        writeFileSync(join(dir, "analysis.json"), JSON.stringify({ finding, steps: 0, tokens: 0, trace: [] }, null, 2));
        writeFileSync(join(dir, "fix.patch"), "");
        console.error(`nightshift: ${noKey}`);
        process.exitCode = 1;
        return;
      }
      const analysis = await analyze({
        event: e,
        cwd,
        model: resolveEngine(),
        deployments: parseDeployments(env.NIGHTSHIFT_DEPLOYMENTS),
        vercel: await vercelContext(e, join(contextDir(values.context), "vercel.json")),
        regressionOf:
          env.NIGHTSHIFT_REGRESSION === "true" && Number(env.NIGHTSHIFT_ISSUE) > 0
            ? Number(env.NIGHTSHIFT_ISSUE)
            : undefined,
        maxSteps: values["max-steps"] ? Number(values["max-steps"]) : undefined,
      });
      const dir = resultDir(values.out);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "analysis.json"), JSON.stringify({ ...analysis, patch: undefined }, null, 2));
      writeFileSync(join(dir, "fix.patch"), analysis.patch);
      console.log(
        `verdict: ${analysis.finding.verdict} (${Math.round(analysis.finding.confidence * 100)}%), gate: ${analysis.gate ? (analysis.gate.ok ? "passed" : analysis.gate.reasons.join("; ")) : "n/a"}`,
      );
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
        analysis = {
          ...JSON.parse(readFileSync(join(dir, "analysis.json"), "utf8")),
          patch: existsSync(join(dir, "fix.patch")) ? readFileSync(join(dir, "fix.patch"), "utf8") : "",
        };
      } else {
        // the investigate job crashed or timed out: still tell people
        analysis = {
          finding: {
            verdict: "unsure",
            title: `${e.name} on ${e.routePath ?? e.path}`,
            summary: "The investigation job failed before reaching a conclusion. Check the workflow logs.",
            rootCause: "unknown",
            evidence: [],
            confidence: 0,
          },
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
        model: resolveEngine(),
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
        const msg = slackMessage({
          event: e,
          finding: r.finding ?? r.analysis.finding,
          repo,
          prUrl: r.prUrl,
          commitSubject: await commitSubjectOf(cwd, r.analysis.finding.culpritCommit),
        });
        writeFileSync(join(dir, "slack.json"), JSON.stringify(msg, null, 2));
        console.log(`wrote ${dir}`);
      }
      console.log(
        `\n${r.skipped ? "skipped (duplicate)" : `verdict: ${r.finding?.verdict}`} · ${r.steps} steps · ${r.tokens} tokens${r.prUrl ? ` · ${r.prUrl}` : ""}`,
      );
      return;
    }

    case "learn": {
      // a nightshift fix PR or issue was closed (GITHUB_EVENT_PATH), or --pr N / --issue N for a local look
      const repo = need("GITHUB_REPOSITORY");
      const gh = new GitHub(repo, need("GITHUB_TOKEN"));
      let outcome: Outcome | undefined;
      const raw =
        !values.pr && !values.issue && env.GITHUB_EVENT_PATH
          ? JSON.parse(readFileSync(values.event ?? env.GITHUB_EVENT_PATH, "utf8"))
          : {};
      const prNumber = values.pr ? Number(values.pr) : raw.pull_request?.number;
      const issueNumber = values.issue ? Number(values.issue) : raw.issue?.number;
      if (prNumber) {
        const pr =
          raw.pull_request ??
          (await gh.call<{ number: number; merged: boolean; body: string | null; head: { ref: string } }>(
            "GET",
            `/pulls/${prNumber}`,
          ));
        if (!String(pr.head?.ref ?? "").startsWith("nightshift/fix-")) return console.log("not a nightshift fix PR");
        outcome = await outcomeFromPull(gh, { number: pr.number, merged: !!pr.merged, body: pr.body });
      } else if (issueNumber) {
        const issue =
          raw.issue ??
          (await gh.call<{ number: number; title: string; body: string | null }>("GET", `/issues/${issueNumber}`));
        outcome = await outcomeFromIssue(gh, repo, issue);
      } else throw new Error("learn needs a pull_request or issues event, or --pr N / --issue N");
      if (!outcome) return console.log("nothing to learn: no rejection, no edits and no comments from the team");
      const noKey = missingKey();
      if (noKey && env.GITHUB_ACTIONS === "true") return console.log(`skipping: ${noKey}`);
      const lesson = await draftLesson(resolveEngine(), outcome);
      if (!lesson) return console.log("nothing reusable in this incident");
      console.log(lessonMarkdown(lesson));
      output("lesson", JSON.stringify(lesson));
      return;
    }

    case "learn-publish": {
      // the lesson comes from the learn job, which ran the model; this job only writes it
      const repo = need("GITHUB_REPOSITORY");
      const l = JSON.parse(need("NIGHTSHIFT_LESSON")) as Lesson;
      if (
        !Number.isInteger(l.issue) ||
        typeof l.text !== "string" ||
        typeof l.heading !== "string" ||
        !Array.isArray(l.files)
      )
        throw new Error("NIGHTSHIFT_LESSON is not a lesson");
      const lesson: Lesson = {
        issue: l.issue,
        pr: Number.isInteger(l.pr) ? l.pr : undefined,
        heading: l.heading.replace(/\s+/g, " ").slice(0, 200),
        files: l.files
          .map(String)
          .filter((f) => /^[\w./@-]+$/.test(f))
          .slice(0, 8),
        text: l.text.replace(/\s+/g, " ").slice(0, 800),
      };
      const url = await publishLesson(new GitHub(repo, env.NIGHTSHIFT_PR_TOKEN || need("GITHUB_TOKEN")), repo, lesson);
      console.log(url ? `lesson added: ${url}` : "lesson was already there");
      return;
    }

    case "bench": {
      // nightshift bench capture|run|report  (see src/bench.ts)
      const b = await import("./bench.js");
      const sub = positionals[1];
      const incidentsDir = resolve(values.incidents ?? join(cwd, "examples/shop/bench/incidents"));
      const paths = b.benchPaths(incidentsDir, values.work);
      if (sub === "report") {
        const files = positionals.slice(2).map((f) => resolve(f));
        console.log(b.report(b.readResults(files)));
        return;
      }
      const list = b.loadIncidents(incidentsDir, values.only);
      if (!list.length) throw new Error(`no incidents in ${incidentsDir}`);
      if (sub === "capture") {
        for (const inc of list) {
          try {
            await b.captureIncident(inc, paths);
          } catch (e) {
            console.error(`${inc.id}: ${e instanceof Error ? e.message : e}`);
            process.exitCode = 1;
          }
        }
        return;
      }
      if (sub === "run") {
        const setups = (values.setup ?? "full").split(",") as ("full" | "nogate" | "plain")[];
        const out = resolve(values.out ?? join(incidentsDir, "..", "results"));
        mkdirSync(out, { recursive: true });
        const model = resolveEngine();
        const resultsFile = join(out, "results.jsonl");
        for (const inc of list)
          for (const setup of setups) {
            const r = await b.runIncident(inc, paths, setup, model, out, () => {});
            appendFileSync(resultsFile, `${JSON.stringify(r)}\n`);
            console.log(
              `${inc.id} [${setup}] ${r.verdict}${r.prOpened ? " +PR" : ""} -> ${r.correct ? "correct" : r.wrongPR ? "WRONG PR" : r.verdictOk ? "right call" : "wrong call"} · culprit ${r.culpritOk ? "ok" : "no"} · ${Math.round(r.durationMs / 1000)}s · ${Number.isFinite(r.costUsd) ? `$${r.costUsd}` : "cost n/a"}${r.error ? ` · error: ${r.error.slice(0, 120)}` : ""}`,
            );
          }
        console.log(`\nresults: ${resultsFile}`);
        return;
      }
      throw new Error("usage: nightshift bench capture|run|report");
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
      console.log(
        `\nsee it rendered: https://app.slack.com/block-kit-builder/#${encodeURIComponent(JSON.stringify({ blocks: msg.blocks }))}`,
      );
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

async function runInit() {
  const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
  const started = Date.now();
  console.log("nightshift init\n");
  const r = await init({
    cwd,
    io: terminalIO(),
    yes: values.yes,
    force: values.force,
    skipInstall: values["skip-install"],
    app: values.app,
    pkg: env.NIGHTSHIFT_PACKAGE,
    template: readFileSync(join(pkgRoot, "templates", "nightshift.yml"), "utf8"),
  });
  console.log(`\nDone (${Math.round((Date.now() - started) / 1000)}s):`);
  for (const d of r.done) console.log(`  ✓ ${d}`);
  if (r.todo.length) {
    console.log("\nLeft for you:");
    for (const [i, t] of r.todo.entries()) console.log(`  ${i + 1}. ${t}`);
  }
}

main().catch((err) => {
  console.error(`nightshift: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
