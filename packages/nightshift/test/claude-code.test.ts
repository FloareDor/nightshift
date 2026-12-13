/**
 * The claude-code engine, against a fake `claude` on PATH that edits the repo and prints
 * stream-json like the real CLI. Checks the wiring: flags, env, parsing, and that the gate
 * still decides.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CC_DENY, claudeArgs, claudeEnv, findingSchema, StreamReader } from "../src/agent/claude-code.js";
import { analyze } from "../src/agent/investigate.js";
import { parseEvent } from "../src/event.js";
import { providerForKey } from "../src/init.js";
import { defaultSpec, missingKey, resolveEngine, resolveModel } from "../src/model.js";

const BUGGY = `export function discounted(total, coupon) {
  if (!coupon) return total;
  if (coupon.kind === "percent") total * (1 - coupon.percent / 100);
  return total;
}
`;
const FIXED = BUGGY.replace('if (coupon.kind === "percent") total *', 'if (coupon.kind === "percent") return total *');
const REGRESSION = `import { test } from "node:test";
import assert from "node:assert";
import { discounted } from "../src/price.mjs";
test("percent coupon", () => assert.equal(discounted(50, { kind: "percent", percent: 10 }), 45));
`;

const event = parseEvent({
  v: 1,
  fingerprint: "1a2b3c4d",
  name: "TypeError",
  message: "Cannot read properties of undefined (reading 'toFixed')",
  stack: "TypeError: x\n    at formatPrice (/var/task/.next/server/chunks/1.js:1:1)",
  path: "/checkout",
  method: "GET",
  at: "2026-12-01T03:12:00.000Z",
});

/** Prints what the real CLI prints, after doing what the scenario says. */
const FAKE = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const dir = process.env.FAKE_CC_DIR;
let prompt = "";
process.stdin.on("data", (d) => (prompt += d));
process.stdin.on("end", () => {
  fs.writeFileSync(path.join(dir, "seen.json"), JSON.stringify({ args: process.argv.slice(2), prompt, env: process.env }));
  const scenario = JSON.parse(fs.readFileSync(path.join(dir, "scenario.json"), "utf8"));
  for (const [f, content] of Object.entries(scenario.write ?? {})) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
  }
  const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
  out({ type: "system", subtype: "init", model: "claude-sonnet-5-5", tools: ["Bash"] });
  out({ type: "assistant", message: { id: "m1", content: [{ type: "text", text: "Looking at the coupon code." }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "git log -3" } }] } });
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "abc123 checkout: percent coupons" }] } });
  out({ type: "assistant", message: { id: "m2", content: [{ type: "tool_use", id: "t2", name: "StructuredOutput", input: scenario.finding ?? {} }] } });
  out({ type: "result", subtype: "success", is_error: false, num_turns: 3, usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 50 }, structured_output: scenario.finding });
  if (scenario.stderr) process.stderr.write(scenario.stderr);
  process.exit(scenario.exit ?? 0);
});
`;

const FINDING_FIX = {
  verdict: "fix",
  title: "checkout crashes on percent coupons",
  summary: "The percent branch forgot to return.",
  rootCause: "src/price.mjs: missing return in the percent branch",
  why: "The percent coupon branch computed the price but never returned it.",
  evidence: ["src/price.mjs:3"],
  confidence: 0.9,
  testFile: "test/percent.test.mjs",
};

const dirs: string[] = [];
let fakeDir: string;
const saved = { ...process.env };

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd }).toString();
}

function makeRepo(): string {
  const cwd = mkdtempSync(join(tmpdir(), "nightshift-cc-"));
  dirs.push(cwd);
  mkdirSync(join(cwd, "src"));
  mkdirSync(join(cwd, "test"));
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ type: "module", scripts: { test: "node --test" } }));
  writeFileSync(join(cwd, "src/price.mjs"), BUGGY);
  writeFileSync(join(cwd, "test/none.test.mjs"), `import { test } from "node:test";\ntest("ok", () => {});\n`);
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", "checkout: percent coupons");
  return cwd;
}

function scenario(s: { write?: Record<string, string>; finding?: unknown; exit?: number; stderr?: string }) {
  writeFileSync(join(fakeDir, "scenario.json"), JSON.stringify(s));
}

function seen(): { args: string[]; prompt: string; env: Record<string, string> } {
  return JSON.parse(readFileSync(join(fakeDir, "seen.json"), "utf8"));
}

beforeEach(() => {
  fakeDir = mkdtempSync(join(tmpdir(), "nightshift-fakecc-"));
  dirs.push(fakeDir);
  writeFileSync(join(fakeDir, "claude"), FAKE);
  chmodSync(join(fakeDir, "claude"), 0o755);
  process.env.PATH = `${fakeDir}${delimiter}${process.env.PATH}`;
  process.env.FAKE_CC_DIR = fakeDir;
  process.env.CLAUDE_CODE_OAUTH_TOKEN = "test-oauth-token-not-real";
  process.env.GITHUB_TOKEN = "test-github-token-not-real";
});

afterEach(() => {
  process.env = { ...saved };
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("claude-code engine", () => {
  it("runs the CLI, parses its conclusion, and the gate accepts a real fix", async () => {
    const cwd = makeRepo();
    scenario({
      write: { [join(cwd, "src/price.mjs")]: FIXED, [join(cwd, "test/percent.test.mjs")]: REGRESSION },
      finding: FINDING_FIX,
    });
    const a = await analyze({ event, cwd, model: { engine: "claude-code" }, sourceMaps: false, log: () => {} });
    expect(a.finding.verdict).toBe("fix");
    expect(a.gate?.ok).toBe(true);
    expect(a.patch).toContain("return total *");
    expect(a.model).toBe("claude-code/claude-sonnet-5-5");
    expect(a.steps).toBe(3);
    expect(a.usage).toEqual({ input: 1110, output: 50, cachedInput: 1000 });
    expect(a.trace.map((t) => t.tool ?? "text")).toEqual(["text", "Bash"]);
    expect(a.trace[1].output).toContain("percent coupons");

    const s = seen();
    expect(s.prompt).toContain("Cannot read properties of undefined");
    expect(s.prompt).toContain("report your conclusion");
    expect(s.args).toContain("--json-schema");
    expect(s.env.CLAUDE_CODE_OAUTH_TOKEN).toBe("test-oauth-token-not-real");
    expect(s.env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe("1");
    expect(s.env.GITHUB_TOKEN).toBeUndefined();
  });

  it("still goes through the gate: a fix without a failing test becomes a diagnosis", async () => {
    const cwd = makeRepo();
    scenario({ write: { [join(cwd, "src/price.mjs")]: FIXED }, finding: FINDING_FIX });
    const a = await analyze({ event, cwd, model: { engine: "claude-code" }, sourceMaps: false, log: () => {} });
    expect(a.finding.verdict).toBe("diagnosis");
    expect(a.gate?.ok).toBe(false);
  });

  it("reports unsure, with the reason, when the CLI gives no valid conclusion", async () => {
    const cwd = makeRepo();
    scenario({ finding: { verdict: "maybe" }, exit: 1 });
    const a = await analyze({ event, cwd, model: { engine: "claude-code" }, sourceMaps: false, log: () => {} });
    expect(a.finding.verdict).toBe("unsure");
    expect(a.finding.summary).toMatch(/no valid conclusion/);
  });

  it("says what is missing when the CLI fails without a token or key", async () => {
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
    delete process.env.ANTHROPIC_API_KEY;
    const cwd = makeRepo();
    scenario({ exit: 1, stderr: "Invalid API key · Please run /login" });
    const a = await analyze({ event, cwd, model: { engine: "claude-code" }, sourceMaps: false, log: () => {} });
    expect(a.finding.verdict).toBe("unsure");
    expect(a.finding.summary).toMatch(/claude setup-token/);
  });

  it("gives the CLI only the repo tools, no web, no prompts, and no push", () => {
    const args = claudeArgs({ system: "s", schema: "{}" });
    expect(args).toEqual(
      expect.arrayContaining(["-p", "--strict-mcp-config", "--permission-prompts", "none", "Bash(git push *)"]),
    );
    expect(args[args.indexOf("--tools") + 1]).toBe("Bash,Read,Edit,Write,Glob,Grep");
    expect(args.join(" ")).not.toMatch(/WebFetch|WebSearch|dangerously|bypassPermissions/);
    expect(CC_DENY).toContain("Bash(git remote *)");
  });

  it("passes one credential and nothing else secret", () => {
    const env = claudeEnv({ ...process.env, ANTHROPIC_API_KEY: "a", NIGHTSHIFT_SLACK_WEBHOOK: "w", VERCEL_TOKEN: "v" });
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe("test-oauth-token-not-real");
    expect(env.ANTHROPIC_API_KEY).toBeUndefined(); // the plan token wins, the key is not passed too
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe("1");
  });

  it("sends a schema the CLI accepts (no $schema key) with the verdicts", () => {
    const s = JSON.parse(findingSchema());
    expect(s.$schema).toBeUndefined();
    expect(s.properties.verdict.enum).toEqual(["fix", "diagnosis", "not_code", "unsure"]);
    expect(s.required).toEqual(expect.arrayContaining(["verdict", "why", "confidence"]));
  });

  it("ignores junk lines in the stream", () => {
    const r = new StreamReader();
    r.line("not json");
    r.line(JSON.stringify({ type: "result", is_error: true, result: "rate limited" }));
    expect(r.summary().error).toMatch(/rate limited/);
  });
});

describe("picking the engine", () => {
  it("a Claude plan token alone picks claude-code; any API key keeps the default loop", () => {
    expect(defaultSpec({ CLAUDE_CODE_OAUTH_TOKEN: "t" })).toBe("claude-code");
    expect(defaultSpec({ CLAUDE_CODE_OAUTH_TOKEN: "t", ANTHROPIC_API_KEY: "k" })).toBe("anthropic:claude-sonnet-5-5");
    expect(defaultSpec({ AI_GATEWAY_API_KEY: "k" })).toBe("gateway:anthropic/claude-sonnet-5.5");
  });

  it("parses claude-code specs; resolveModel (AI SDK only) refuses them", () => {
    expect(resolveEngine("claude-code")).toEqual({ engine: "claude-code", model: undefined });
    expect(resolveEngine("claude-code:opus")).toEqual({ engine: "claude-code", model: "opus" });
    expect(() => resolveModel("claude-code")).toThrow(/can't be used here/);
  });

  it("init recognizes a setup-token token", () => {
    expect(providerForKey(`sk-ant-oat01-${"x".repeat(20)}`)).toBe("claude-code");
    expect(providerForKey(`sk-ant-api03-${"x".repeat(20)}`)).toBe("anthropic");
  });
});

describe("missing model key", () => {
  it("names the secret to add, or the Claude plan option", () => {
    expect(missingKey({})).toMatch(/No model key is set.*CLAUDE_CODE_OAUTH_TOKEN/);
    expect(missingKey({ NIGHTSHIFT_MODEL: "openai:gpt-5.1" })).toMatch(/OPENAI_API_KEY/);
    expect(missingKey({ NIGHTSHIFT_MODEL: "openai:gpt-5.1", ANTHROPIC_API_KEY: "k" })).toMatch(
      /"openai:gpt-5.1" but OPENAI_API_KEY is not set/,
    );
    expect(missingKey({ ANTHROPIC_API_KEY: "k" })).toBeUndefined();
    expect(missingKey({ CLAUDE_CODE_OAUTH_TOKEN: "t" })).toBeUndefined();
    expect(missingKey({ AI_GATEWAY_API_KEY: "k" })).toBeUndefined();
  });
});
