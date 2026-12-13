/**
 * The agent loop and the fix gate against a real (tiny) git repo, with a scripted
 * model. No network: MockLanguageModelV3 replays tool calls step by step.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LanguageModelV3GenerateResult } from "@ai-sdk/provider";
import { MockLanguageModelV3 } from "ai/test";
import { afterEach, describe, expect, it } from "vitest";
import { analyze } from "../src/agent/investigate.js";
import { parseEvent } from "../src/event.js";
import type { ErrorEvent } from "../src/types.js";

const BUGGY = `export function discounted(total, coupon) {
  if (!coupon) return total;
  if (coupon.kind === "fixed") return total - coupon.amount;
  if (coupon.kind === "percent") total * (1 - coupon.percent / 100);
}

export function formatPrice(n) {
  return "$" + n.toFixed(2);
}
`;

const FIXED = BUGGY.replace(`if (coupon.kind === "percent") total *`, `if (coupon.kind === "percent") return total *`);

const EXISTING_TEST = `import { test } from "node:test";
import assert from "node:assert";
import { discounted, formatPrice } from "../src/price.mjs";
test("fixed coupon", () => assert.equal(formatPrice(discounted(50, { kind: "fixed", amount: 10 })), "$40.00"));
`;

const REGRESSION_TEST = `import { test } from "node:test";
import assert from "node:assert";
import { discounted, formatPrice } from "../src/price.mjs";
test("percent coupon", () => assert.equal(formatPrice(discounted(50, { kind: "percent", percent: 10 })), "$45.00"));
`;

const event: ErrorEvent = parseEvent({
  v: 1,
  fingerprint: "1a2b3c4d",
  name: "TypeError",
  message: "Cannot read properties of undefined (reading 'toFixed')",
  stack: `TypeError: Cannot read properties of undefined (reading 'toFixed')
    at formatPrice (/var/task/.next/server/chunks/412-3f9a2c1b.js:1:2345)
    at CheckoutPage (/var/task/.next/server/app/checkout/page-9c1d2e3f.js:1:999)`,
  path: "/checkout",
  method: "GET",
  routePath: "/checkout",
  at: "2026-12-01T03:12:00.000Z",
});

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd }).toString();
}

function makeRepo(): string {
  const cwd = mkdtempSync(join(tmpdir(), "nightshift-test-"));
  dirs.push(cwd);
  mkdirSync(join(cwd, "src"));
  mkdirSync(join(cwd, "test"));
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ type: "module", scripts: { test: "node --test" } }));
  writeFileSync(join(cwd, "src/price.mjs"), BUGGY);
  writeFileSync(join(cwd, "test/price.test.mjs"), EXISTING_TEST);
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", "checkout: support percent coupons");
  return cwd;
}

type Call = { tool: string; input: Record<string, unknown> };

/** A model that makes one tool call per step, in order. */
function scripted(calls: Call[]) {
  const results: LanguageModelV3GenerateResult[] = calls.map((c, i) => ({
    content: [{ type: "tool-call", toolCallId: `call-${i}`, toolName: c.tool, input: JSON.stringify(c.input) }],
    finishReason: { unified: "tool-calls", raw: "tool_use" },
    usage: {
      inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 20, text: 20, reasoning: 0 },
    },
    warnings: [],
  }));
  return new MockLanguageModelV3({ doGenerate: results });
}

const finish = (verdict: string, confidence = 0.9) => ({
  tool: "finish",
  input: {
    verdict,
    title: "checkout crashes when a percent coupon is applied",
    summary: "discounted() has no return for percent coupons, so formatPrice gets undefined.",
    rootCause: "missing return in the percent branch of discounted()",
    why: "discounted() forgets to return in the percent branch.",
    evidence: ["src/price.mjs:4"],
    confidence,
  },
});

const writeTest = { tool: "write_file", input: { path: "test/coupon.test.mjs", content: REGRESSION_TEST } };
const writeFix = { tool: "write_file", input: { path: "src/price.mjs", content: FIXED } };
const quiet = () => {};

describe("analyze + gate", () => {
  it("accepts a fix whose test fails before and passes after", async () => {
    const cwd = makeRepo();
    const model = scripted([writeTest, { tool: "bash", input: { command: "npm test" } }, writeFix, finish("fix")]);
    const a = await analyze({ event, cwd, model, log: quiet });

    expect(a.finding.verdict).toBe("fix");
    expect(a.gate?.ok).toBe(true);
    expect(a.gate?.proof).toMatch(/without the fix: tests FAIL/);
    expect(a.gate?.proof).toMatch(/with the fix: tests PASS/);
    expect(a.patch).toContain("test/coupon.test.mjs");
    expect(a.patch).toContain("return total *");
    expect(a.steps).toBe(4);
    // the gate restored the fixed source after its "without the fix" run
    expect(readFileSync(join(cwd, "src/price.mjs"), "utf8")).toBe(FIXED);
    // the model saw the bash output of the failing run
    const prompt = JSON.stringify(model.doGenerateCalls[2].prompt);
    expect(prompt).toContain("exit 1");
  }, 30_000);

  it("downgrades a fix whose test does not reproduce the bug", async () => {
    const cwd = makeRepo();
    const weakTest = {
      tool: "write_file",
      input: { path: "test/coupon.test.mjs", content: EXISTING_TEST.replace("fixed coupon", "fixed again") },
    };
    const a = await analyze({ event, cwd, model: scripted([weakTest, writeFix, finish("fix")]), log: quiet });

    expect(a.finding.verdict).toBe("diagnosis");
    expect(a.gate?.ok).toBe(false);
    expect(a.gate?.reasons.join()).toMatch(/passes even without the fix/);
  }, 30_000);

  it("downgrades a fix with no regression test", async () => {
    const cwd = makeRepo();
    const a = await analyze({ event, cwd, model: scripted([writeFix, finish("fix")]), log: quiet });
    expect(a.finding.verdict).toBe("diagnosis");
    expect(a.gate?.reasons).toContain("no regression test was added");
  }, 30_000);

  it("rejects error hiding", async () => {
    const cwd = makeRepo();
    const hiding = {
      tool: "write_file",
      input: {
        path: "src/price.mjs",
        content: BUGGY.replace(`return "$" + n.toFixed(2);`, `try { return "$" + n.toFixed(2); } catch {}`),
      },
    };
    const a = await analyze({ event, cwd, model: scripted([writeTest, hiding, finish("fix")]), log: quiet });
    expect(a.finding.verdict).toBe("diagnosis");
    expect(a.gate?.reasons.join()).toMatch(/empty catch/);
  }, 30_000);

  it("rejects fixes that touch CI config", async () => {
    const cwd = makeRepo();
    const ci = { tool: "write_file", input: { path: ".github/workflows/x.yml", content: "on: push\n" } };
    const a = await analyze({ event, cwd, model: scripted([writeTest, writeFix, ci, finish("fix")]), log: quiet });
    expect(a.finding.verdict).toBe("diagnosis");
    expect(a.gate?.reasons.join()).toMatch(/CI\/config/);
  }, 30_000);

  it("downgrades low confidence fixes", async () => {
    const cwd = makeRepo();
    const a = await analyze({ event, cwd, model: scripted([writeTest, writeFix, finish("fix", 0.3)]), log: quiet });
    expect(a.finding.verdict).toBe("diagnosis");
    expect(a.gate?.reasons.join()).toMatch(/confidence 0.3/);
  }, 30_000);

  it("still sees the fix if the agent committed it", async () => {
    const cwd = makeRepo();
    const commit = {
      tool: "bash",
      input: { command: "git add -A && git -c user.name=a -c user.email=a@a commit -qm fix" },
    };
    const a = await analyze({ event, cwd, model: scripted([writeTest, writeFix, commit, finish("fix")]), log: quiet });
    expect(a.gate?.ok).toBe(true);
    expect(git(cwd, "log", "--oneline").trim().split("\n")).toHaveLength(1);
  }, 30_000);

  it("reports not_code without touching the repo", async () => {
    const cwd = makeRepo();
    const a = await analyze({ event, cwd, model: scripted([finish("not_code", 0.8)]), log: quiet });
    expect(a.finding.verdict).toBe("not_code");
    expect(a.gate).toBeUndefined();
    expect(a.patch).toBe("");
  }, 30_000);

  it("refuses git push from the agent", async () => {
    const cwd = makeRepo();
    const model = scripted([{ tool: "bash", input: { command: "git push origin main" } }, finish("unsure", 0)]);
    await analyze({ event, cwd, model, log: quiet });
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain("refused");
  }, 30_000);

  it("falls back to unsure when the agent never finishes", async () => {
    const cwd = makeRepo();
    const ls = { tool: "bash", input: { command: "ls" } };
    const a = await analyze({ event, cwd, model: scripted([ls, ls, ls]), maxSteps: 3, log: quiet });
    expect(a.finding.verdict).toBe("unsure");
    expect(a.steps).toBe(3);
  }, 30_000);
});

describe("parseEvent", () => {
  const base = {
    v: 1,
    fingerprint: "1a2b3c4d",
    name: "Error",
    message: "x",
    stack: "",
    path: "/",
    method: "GET",
    at: "2026-12-01T00:00:00Z",
  };

  it("rejects fingerprints that could break out of a branch name or shell", () => {
    expect(() => parseEvent({ ...base, fingerprint: "1a2b; rm -rf /" })).toThrow(/fingerprint/);
  });

  it("drops shas that are not hex", () => {
    expect(parseEvent({ ...base, sha: "$(curl evil)" }).sha).toBeUndefined();
    expect(parseEvent({ ...base, sha: "abc1234" }).sha).toBe("abc1234");
  });

  it("rejects unknown versions and bad timestamps", () => {
    expect(() => parseEvent({ ...base, v: 2 })).toThrow(/version/);
    expect(() => parseEvent({ ...base, at: "yesterday" })).toThrow(/timestamp/);
  });
});

describe("rate limit retries", () => {
  it("waits as long as the provider asks, then continues", async () => {
    const { withRetry, retryDelayMs } = await import("../src/retry.js");
    const { APICallError } = await import("@ai-sdk/provider");
    const ok = scripted([finish("unsure", 0)]);
    let calls = 0;
    const flaky = new MockLanguageModelV3({
      doGenerate: async (opts) => {
        if (calls++ === 0) {
          throw new APICallError({
            message: "Rate limit exceeded. Retry after 60s.",
            url: "x",
            requestBodyValues: {},
            statusCode: 429,
            isRetryable: true,
          });
        }
        return ok.doGenerate(opts);
      },
    });
    const waits: number[] = [];
    const model = withRetry(flaky, { sleep: async (ms) => void waits.push(ms), log: quiet });
    const cwd = makeRepo();
    const a = await analyze({ event, cwd, model, log: quiet });
    expect(a.finding.verdict).toBe("unsure");
    expect(calls).toBe(2);
    expect(waits[0]).toBeGreaterThanOrEqual(61_000);
    expect(retryDelayMs(new Error("syntax error"), 0)).toBeUndefined();
  }, 30_000);
});
