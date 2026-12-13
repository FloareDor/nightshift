import { execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { searchLogs } from "../src/agent/tools.js";
import { causeChain } from "../src/next.js";
import { checkRevert, shouldSuggestRevert } from "../src/revert.js";
import { envKeysInCode, errorSignals, vercelSignals } from "../src/signals.js";
import { slackMessage } from "../src/slack.js";
import type { ErrorEvent, Finding } from "../src/types.js";
import { fetchVercelContext, parseVercelContext } from "../src/vercel.js";

const base: ErrorEvent = {
  v: 1,
  fingerprint: "abcd1234",
  name: "Error",
  message: "",
  stack: "",
  path: "/checkout",
  method: "POST",
  routePath: "/checkout",
  at: "2026-12-11T03:12:00.000Z",
};

class StripeAuthenticationError extends Error {
  type = "StripeAuthenticationError";
  statusCode = 401;
  constructor(m: string) {
    super(m);
    this.name = "StripeAuthenticationError";
  }
}

describe("cause chain (hook side)", () => {
  it("keeps the fields that say where an error came from, redacted", () => {
    const err = new StripeAuthenticationError("Invalid API Key provided: sk_live_abcdefgh12345678");
    expect(causeChain(err)).toBe("StripeAuthenticationError {statusCode: 401, type: StripeAuthenticationError}");
    const net = new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432"), {
        code: "ECONNREFUSED",
        syscall: "connect",
      }),
    });
    expect(causeChain(net)).toContain("caused by Error {code: ECONNREFUSED, syscall: connect}: connect ECONNREFUSED");
    expect(causeChain(new Error("plain"))).toBeUndefined();
  });
});

describe("error signals", () => {
  it("spots rejected credentials", () => {
    const s = errorSignals({
      ...base,
      name: "StripeAuthenticationError",
      message: "Invalid API Key provided: <stripe-key>",
      cause: "StripeAuthenticationError {statusCode: 401}",
    });
    expect(s.map((x) => x.kind)).toContain("auth");
    expect(s[0].text).toContain("Stripe rejected our credentials (HTTP 401)");
  });
  it("spots network failures, rate limits, database limits and missing config", () => {
    expect(
      errorSignals({
        ...base,
        name: "TypeError",
        message: "fetch failed",
        cause: "caused by Error {code: ECONNREFUSED}: connect ECONNREFUSED",
      })[0].kind,
    ).toBe("network");
    expect(errorSignals({ ...base, message: "429 Too Many Requests" }).map((x) => x.kind)).toContain("rate_limit");
    expect(
      errorSignals({
        ...base,
        name: "PrismaClientKnownRequestError",
        message: "Timed out fetching a new connection from the connection pool",
        cause: "PrismaClientKnownRequestError {code: P2024}",
      }).map((x) => x.kind),
    ).toContain("db_limit");
    expect(errorSignals({ ...base, message: "RESEND_API_KEY is missing" })[0]).toMatchObject({ kind: "env_missing" });
  });
  it("stays quiet on ordinary bugs", () => {
    expect(
      errorSignals({ ...base, name: "TypeError", message: "Cannot read properties of undefined (reading 'toFixed')" }),
    ).toEqual([]);
  });
});

describe("vercel", () => {
  const ndjson = [
    {
      timestampInMs: Date.parse("2026-12-11T03:11:58Z"),
      level: "error",
      message: "StripeAuthenticationError: Invalid API Key provided: sk_live_abcdefgh12345678",
      requestPath: "/checkout",
      responseStatusCode: 500,
    },
    {
      timestampInMs: Date.parse("2026-12-11T03:11:00Z"),
      level: "info",
      message: "GET / 200",
      requestPath: "/",
      responseStatusCode: 200,
    },
    { timestampInMs: Date.parse("2026-12-10T01:00:00Z"), level: "error", message: "old noise", requestPath: "/" },
  ]
    .map((x) => JSON.stringify(x))
    .join("\n");

  const fakeFetch = (async (url: string) => {
    const u = new URL(url);
    if (u.pathname === "/v6/deployments")
      return Response.json({
        deployments: [
          {
            uid: "dpl_new",
            url: "shop-new.vercel.app",
            created: Date.parse("2026-12-11T03:05:00Z"),
            state: "READY",
            meta: { githubCommitSha: "b".repeat(40) },
          },
          {
            uid: "dpl_old",
            created: Date.parse("2026-12-10T10:00:00Z"),
            state: "READY",
            meta: { githubCommitSha: "a".repeat(40) },
          },
        ],
      });
    if (u.pathname.endsWith("/env")) {
      expect(u.searchParams.has("decrypt")).toBe(false);
      return Response.json({
        envs: [
          {
            key: "STRIPE_SECRET_KEY",
            target: ["production"],
            createdAt: Date.parse("2026-11-01T00:00:00Z"),
            updatedAt: Date.parse("2026-12-11T03:01:00Z"),
            value: "encrypted-blob",
          },
          { key: "DATABASE_URL", target: ["production", "preview"], createdAt: 1, updatedAt: 1 },
        ],
      });
    }
    if (u.pathname.includes("/runtime-logs")) return new Response(`${ndjson}\n`);
    return new Response("nope", { status: 404 });
  }) as unknown as typeof fetch;

  it("collects deploys, env metadata (never values) and redacted logs near the error", async () => {
    const v = await fetchVercelContext(base, {
      token: "t",
      project: "prj_1",
      team: "team_1",
      fetchImpl: fakeFetch,
      logReadMs: 2000,
    });
    expect(v.problems).toEqual([]);
    expect(v.deployments[0]).toMatchObject({ id: "dpl_new", sha: "b".repeat(40) });
    expect(v.env[0]).toEqual({
      key: "STRIPE_SECRET_KEY",
      target: ["production"],
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-12-11T03:01:00.000Z",
    });
    expect(JSON.stringify(v)).not.toContain("encrypted-blob");
    expect(v.logs).toHaveLength(2);
    expect(v.logs[0].message).toContain("<stripe-key>");
    expect(parseVercelContext(JSON.stringify(v))).toEqual(v);

    const keys = new Map([
      ["STRIPE_SECRET_KEY", "lib/stripe.ts:3"],
      ["RESEND_API_KEY", "lib/mail.ts:1"],
    ]);
    const s = vercelSignals(base, v, keys, "2026-12-11T03:05:00Z");
    expect(s.find((x) => x.kind === "env_changed")).toMatchObject({ strength: "strong" });
    expect(s.find((x) => x.kind === "env_changed")!.text).toBe(
      "Env var STRIPE_SECRET_KEY was changed in Vercel 11 min before the error (before the live deploy, so the live deploy uses the new value); read at lib/stripe.ts:3.",
    );
    expect(s.find((x) => x.kind === "env_missing")!.text).toContain(
      "RESEND_API_KEY (lib/mail.ts:1) but it is not set for production",
    );
    expect(s.find((x) => x.kind === "logs")!.text).toContain("1 error lines");
  });

  it("logs tool filters by text, level, path and time", () => {
    const logs = [
      { t: "2026-12-11T03:11:58.000Z", level: "error", path: "/checkout", status: 500, message: "Stripe auth failed" },
      { t: "2026-12-11T03:11:00.000Z", level: "info", path: "/", status: 200, message: "ok" },
      { t: "2026-12-11T02:00:00.000Z", level: "error", path: "/checkout", message: "an hour earlier" },
    ];
    expect(searchLogs(logs, base.at, { level: "error" })).toContain("1 matching lines");
    expect(searchLogs(logs, base.at, { level: "error", minutes: 120 })).toContain("2 matching lines");
    expect(searchLogs(logs, base.at, { contains: "STRIPE" })).toContain("Stripe auth failed");
    expect(searchLogs(logs, base.at, { path: "/nope" })).toContain("no matching lines (3 lines available)");
  });
});

describe("env keys in code", () => {
  it("finds process.env reads, skipping tests and system vars", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ns-env-"));
    mkdirSync(join(dir, "lib"));
    mkdirSync(join(dir, "tests"));
    writeFileSync(
      join(dir, "lib/stripe.ts"),
      'const k = process.env.STRIPE_SECRET_KEY;\nconst n = process.env.NODE_ENV;\nconst m = process.env["MAIL_FROM"];\n',
    );
    writeFileSync(join(dir, "tests/x.test.ts"), "process.env.TEST_ONLY_KEY\n");
    execSync("git init -q && git add -A", { cwd: dir });
    const keys = await envKeysInCode(dir);
    expect([...keys.keys()].sort()).toEqual(["MAIL_FROM", "STRIPE_SECRET_KEY"]);
    expect(keys.get("STRIPE_SECRET_KEY")).toBe("lib/stripe.ts:1");
  });
});

describe("revert check", () => {
  function repo() {
    const dir = mkdtempSync(join(tmpdir(), "ns-rev-"));
    const git = (c: string) => execSync(`git -c user.name=t -c user.email=t@t ${c}`, { cwd: dir }).toString().trim();
    git("init -q -b main");
    writeFileSync(join(dir, "a.txt"), "one\n");
    git("add -A");
    git("commit -q -m base");
    const prev = git("rev-parse HEAD");
    writeFileSync(join(dir, "b.txt"), "culprit\n");
    git("add -A");
    git("commit -q -m culprit");
    const culprit = git("rev-parse HEAD");
    writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
    git("commit -qam unrelated");
    const live = git("rev-parse HEAD");
    return { dir, git, prev, culprit, live };
  }

  it("says revert when the culprit is new in the live deploy and reverts cleanly", async () => {
    const r = repo();
    const info = await checkRevert(r.dir, r.culprit.slice(0, 7), r.live, r.prev);
    expect(info).toMatchObject({ sha: r.culprit, inLiveDeploy: true, introducedByLiveDeploy: true, clean: true });
    expect(shouldSuggestRevert(info)).toBe(true);
    expect(r.git("status --porcelain")).toBe("");
    expect(r.git("worktree list").split("\n")).toHaveLength(1);
  });

  it("does not when the revert conflicts or the commit was already live before", async () => {
    const r = repo();
    writeFileSync(join(r.dir, "b.txt"), "culprit\nedited later\n");
    r.git("commit -qam edit-b");
    const info = await checkRevert(r.dir, r.culprit, "HEAD", r.prev);
    expect(info?.clean).toBe(false);
    expect(shouldSuggestRevert(info, true)).toBe(false);
    const old = await checkRevert(r.dir, r.prev, "HEAD", r.prev);
    expect(old?.introducedByLiveDeploy).toBe(false);
    expect(await checkRevert(r.dir, "not-a-sha")).toBeUndefined();
  });
});

describe("slack with signals and checked reverts", () => {
  const f: Finding = {
    verdict: "not_code",
    title: "Checkout fails: Stripe rejects the API key",
    summary: "",
    rootCause: "",
    why: "STRIPE_SECRET_KEY was rotated in Vercel and the new value is invalid.",
    evidence: [],
    confidence: 0.9,
  };
  it("shows the strongest signal for not_code", () => {
    const m = slackMessage({
      event: base,
      finding: f,
      signals: [
        "Stripe rejected our credentials (HTTP 401): a key that is wrong, expired or rotated is config, not code.",
        "(weak) Runtime logs: ...",
      ],
    });
    const body = JSON.stringify(m.blocks);
    expect(body).toContain("*Signal* Stripe rejected our credentials (HTTP 401)");
    expect(body).not.toContain("Runtime logs");
  });
  it("drops the revert line when the revert was checked and conflicts", () => {
    const fix: Finding = { ...f, verdict: "diagnosis", culpritCommit: "abcdef1", suggestRevert: true };
    const yes = JSON.stringify(
      slackMessage({
        event: base,
        finding: fix,
        repo: "o/r",
        revert: { sha: "abcdef1".padEnd(40, "0"), inLiveDeploy: true, introducedByLiveDeploy: true, clean: true },
      }).blocks,
    );
    const no = JSON.stringify(
      slackMessage({
        event: base,
        finding: fix,
        repo: "o/r",
        revert: { sha: "abcdef1".padEnd(40, "0"), inLiveDeploy: true, introducedByLiveDeploy: true, clean: false },
      }).blocks,
    );
    expect(yes).toContain("reverts cleanly");
    expect(no).not.toContain("Revert");
  });
});
