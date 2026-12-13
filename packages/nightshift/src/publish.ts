/**
 * The publish job: applies the verified patch, pushes the fix branch, opens the PR and reports.
 * Runs no code from the repo.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Analysis } from "./agent/investigate.js";
import { exec } from "./exec.js";
import { FORBIDDEN_PATH } from "./gate.js";
import type { GitHub } from "./github.js";
import { loadPrTemplate } from "./prtemplate.js";
import { prText, reportMarkdown } from "./report.js";
import { postSlack, slackMessage } from "./slack.js";
import type { ErrorEvent, Finding } from "./types.js";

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
  /** Where to push the fix branch. Defaults to the repo on github.com with `pushToken`; tests use a local remote. */
  remote?: string;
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
          `git checkout -q -B ${branch} && git add -A && git -c user.name="nightshift" -c user.email="nightshift@users.noreply.github.com" commit -q -m ${shq(`fix: ${finding.title}`)} && git push -q --force ${shq(o.remote ?? `https://x-access-token:${o.pushToken}@github.com/${o.repo}.git`)} HEAD:refs/heads/${branch}`,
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
  await postSlack(
    o.slackWebhook,
    slackMessage({
      event,
      finding,
      repo: o.repo,
      prUrl,
      issueUrl: o.issueUrl,
      regression: o.regression,
      commitSubject,
      revert: analysis.revert,
      signals: analysis.signals,
    }),
  );
  log(report);
  return { prUrl, finding };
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

/** Subject of the culprit commit, for the Slack message. The sha comes from the model, so it is checked first. */
export async function commitSubjectOf(cwd: string, sha?: string): Promise<string | undefined> {
  if (!sha || !/^[0-9a-f]{7,40}$/.test(sha)) return undefined;
  const r = await exec(`git log -1 --format=%s ${sha}`, { cwd, env: { ...process.env } });
  return r.code === 0 ? r.out.trim().split("\n")[0] || undefined : undefined;
}

function shq(s: string) {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
