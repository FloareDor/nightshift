import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Analysis } from "../src/agent/investigate.js";
import type { GitHub } from "../src/github.js";
import { publish } from "../src/publish.js";
import type { ErrorEvent, Finding } from "../src/types.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd })
    .toString()
    .trim();

/** A bare "GitHub" remote and a clean checkout of it, plus the patch an agent would have made. */
function setup(change: (dir: string) => void, files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "ns-publish-"));
  const remote = join(root, "remote.git");
  git(root, "init", "-q", "--bare", "-b", "main", remote);
  const seed = join(root, "seed");
  git(root, "clone", "-q", remote, seed);
  writeFileSync(join(seed, "coupons.json"), '{ "type": "percentage" }\n');
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(join(seed, f, ".."), { recursive: true });
    writeFileSync(join(seed, f), body);
  }
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "init");
  git(seed, "push", "-q", "origin", "HEAD:main");
  change(seed);
  git(seed, "add", "-A", "-N", ".");
  const patch = execFileSync("git", ["diff", "--binary"], { cwd: seed }).toString();
  const cwd = join(root, "checkout");
  git(root, "clone", "-q", remote, cwd);
  return { remote, cwd, patch };
}

function fakeGitHub() {
  const calls = {
    pulls: [] as Array<{ head: string; base: string; title: string; body: string }>,
    comments: [] as Array<{ issue: number; body: string }>,
  };
  const gh = {
    defaultBranch: async () => "main",
    createPull: async (head: string, base: string, title: string, body: string) => {
      calls.pulls.push({ head, base, title, body });
      return { number: 8, html_url: "https://github.com/o/r/pull/8" };
    },
    comment: async (issue: number, body: string) => void calls.comments.push({ issue, body }),
  } as unknown as GitHub;
  return { gh, calls };
}

const event = {
  v: 1,
  fingerprint: "abc12345",
  name: "TypeError",
  message: "x is undefined",
  method: "POST",
  path: "/checkout",
  at: "2026-12-13T03:12:00Z",
  stack: "",
} as ErrorEvent;
const finding: Finding = {
  verdict: "fix",
  title: "SAVE10 crashes checkout",
  summary: "Coupon type typo.",
  rootCause: "percentage vs percent",
  evidence: ["coupons.json says percentage"],
  confidence: 0.9,
};
const analysis = (patch: string): Analysis => ({
  finding,
  patch,
  gate: { ok: true, reasons: [], changed: [], diff: patch, proof: "FAIL then PASS" },
  steps: 3,
  tokens: 10,
  trace: [],
});
const quiet = { log: () => {} };

describe("publish", () => {
  it("pushes the fix branch, opens the PR and reports on the issue", async () => {
    const { remote, cwd, patch } = setup((d) => writeFileSync(join(d, "coupons.json"), '{ "type": "percent" }\n'));
    const { gh, calls } = fakeGitHub();
    const r = await publish({
      event,
      analysis: analysis(patch),
      cwd,
      github: gh,
      repo: "o/r",
      pushToken: "tok",
      remote,
      issueNumber: 6,
      ...quiet,
    });

    expect(r.prUrl).toBe("https://github.com/o/r/pull/8");
    expect(calls.pulls).toHaveLength(1);
    expect(calls.pulls[0]).toMatchObject({
      head: "nightshift/fix-abc12345",
      base: "main",
      title: "fix: SAVE10 crashes checkout",
    });
    expect(calls.pulls[0].body).toContain("Fixes #6");
    expect(calls.comments[0]).toMatchObject({ issue: 6 });
    expect(calls.comments[0].body).toContain("https://github.com/o/r/pull/8");
    // the branch on the remote holds exactly the fix, committed as nightshift
    expect(git(remote, "show", "nightshift/fix-abc12345:coupons.json")).toBe('{ "type": "percent" }');
    expect(git(remote, "log", "-1", "--format=%an %s", "nightshift/fix-abc12345")).toBe(
      "nightshift fix: SAVE10 crashes checkout",
    );
  });

  it("uses the repo's .nightshift/pr.md as it was before the fix", async () => {
    const { remote, cwd, patch } = setup((d) => writeFileSync(join(d, "coupons.json"), '{ "type": "percent" }\n'), {
      ".nightshift/pr.md": "title: [bot] {{title}}\n{{summary}}\n",
    });
    const { gh, calls } = fakeGitHub();
    await publish({
      event,
      analysis: analysis(patch),
      cwd,
      github: gh,
      repo: "o/r",
      pushToken: "tok",
      remote,
      ...quiet,
    });
    expect(calls.pulls[0]).toMatchObject({ title: "[bot] SAVE10 crashes checkout", body: "Coupon type typo." });
  });

  it("refuses a patch that touches workflows or .nightshift/, and says why", async () => {
    for (const path of [".github/workflows/x.yml", ".nightshift/playbooks/rules.md"]) {
      const { remote, cwd, patch } = setup((d) => {
        mkdirSync(join(d, path, ".."), { recursive: true });
        writeFileSync(join(d, path), "changed\n");
      });
      const { gh, calls } = fakeGitHub();
      const r = await publish({
        event,
        analysis: analysis(patch),
        cwd,
        github: gh,
        repo: "o/r",
        pushToken: "tok",
        remote,
        issueNumber: 6,
        ...quiet,
      });
      expect(r.prUrl).toBeUndefined();
      expect(r.finding.verdict).toBe("diagnosis");
      expect(calls.pulls).toHaveLength(0);
      expect(calls.comments[0].body).toContain("could not apply the patch");
      expect(() => git(remote, "rev-parse", "--verify", "-q", "nightshift/fix-abc12345")).toThrow();
    }
  });

  it("reports a diagnosis when the push fails, without leaking the token", async () => {
    const { cwd, patch } = setup((d) => writeFileSync(join(d, "coupons.json"), '{ "type": "percent" }\n'));
    const { gh, calls } = fakeGitHub();
    const logs: string[] = [];
    const r = await publish({
      event,
      analysis: analysis(patch),
      cwd,
      github: gh,
      repo: "o/r",
      pushToken: "s3cret-token",
      remote: "/nowhere/s3cret-token.git",
      issueNumber: 6,
      log: (m) => logs.push(m),
    });
    expect(r.finding.verdict).toBe("diagnosis");
    expect(calls.pulls).toHaveLength(0);
    expect(calls.comments[0].body).toContain("could not push the fix branch");
    expect(logs.join("\n")).not.toContain("s3cret-token");
  });

  it("opens no PR without a push token", async () => {
    const { cwd, patch } = setup((d) => writeFileSync(join(d, "coupons.json"), '{ "type": "percent" }\n'));
    const { gh, calls } = fakeGitHub();
    const r = await publish({
      event,
      analysis: analysis(patch),
      cwd,
      github: gh,
      repo: "o/r",
      issueNumber: 6,
      ...quiet,
    });
    expect(r.finding.verdict).toBe("diagnosis");
    expect(calls.pulls).toHaveLength(0);
    expect(calls.comments[0].body).toContain("no token to push the fix branch");
    expect(readFileSync(join(cwd, "coupons.json"), "utf8")).toContain("percentage");
  });
});
