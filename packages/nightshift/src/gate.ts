/**
 * The fix gate. Checks run before anything becomes a PR:
 *   1. a regression test was added and real source code changed
 *   2. no error-hiding patterns were added (empty catch, ts-ignore, ...), and the new test
 *      checks a value (a test that only checks "it renders" passes once the error is hidden)
 *   3. the new test FAILS without the fix (it really reproduces the bug)
 *   4. the whole suite PASSES with the fix
 * Anything failing here downgrades the result to a diagnosis.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exec } from "./exec.js";

const TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?$)|(^|\/)(__tests__|tests?)\//;

/** Paths a fix must never touch: CI config runs with repo secrets once the branch is pushed, and .nightshift/ is what the agent is told next time (it changes only through PRs a person writes or the lessons PR). */
export const FORBIDDEN_PATH = /^(\.github\/|\.nightshift\/|\.gitlab-ci|\.circleci\/|\.husky\/|\.npmrc$|\.yarnrc)/;

const HIDING_PATTERNS: Array<[RegExp, string]> = [
  [/catch\s*(\([^)]*\))?\s*\{\s*\}/, "adds an empty catch block"],
  [/\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*(\{\s*\}|null|undefined)\s*\)/, "swallows a promise rejection"],
  [/@ts-(ignore|nocheck|expect-error)/, "silences the type checker"],
  [/eslint-disable/, "disables lint rules"],
];

// Matchers that check a value. toBeTruthy, toBeDefined, not.toThrow and snapshots don't count:
// they also pass when a fix hides the bug instead of fixing it.
const VALUE_ASSERTION = new RegExp(
  [
    String.raw`(?<!\.not)\.(toBe|toEqual|toStrictEqual|toBeCloseTo|toMatch|toMatchObject|toContain|toContainEqual|toHaveLength|toHaveProperty|toBeGreaterThan|toBeGreaterThanOrEqual|toBeLessThan|toBeLessThanOrEqual|toHaveBeenCalledWith|toBeNaN)\(`,
    String.raw`(?<!\.not)\.(toThrow|toThrowError)\(\s*[^)\s]`,
    String.raw`\bassert(\.strict)?\.(equal|strictEqual|deepEqual|deepStrictEqual|match|throws|rejects|notEqual|notStrictEqual)\(`,
  ].join("|"),
);

/** Lines the diff adds to test files. */
export function addedTestLines(diff: string): string {
  const out: string[] = [];
  let inTest = false;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+++ ")) inTest = TEST_FILE.test(l.slice(4).replace(/^b\//, ""));
    else if (inTest && l.startsWith("+")) out.push(l.slice(1));
  }
  return out.join("\n");
}

export function checksAValue(testCode: string): boolean {
  return VALUE_ASSERTION.test(testCode);
}

export interface GateResult {
  ok: boolean;
  reasons: string[];
  changed: string[];
  diff: string;
  proof: string;
}

export function detectTestCommand(cwd: string): string | undefined {
  if (process.env.NIGHTSHIFT_TEST_CMD) return process.env.NIGHTSHIFT_TEST_CMD;
  const pkgPath = join(cwd, "package.json");
  if (!existsSync(pkgPath)) return undefined;
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  if (!pkg.scripts?.test || /no test specified/.test(pkg.scripts.test)) return undefined;
  if (existsSync(join(cwd, "pnpm-lock.yaml"))) return "pnpm test";
  if (existsSync(join(cwd, "yarn.lock"))) return "yarn test";
  if (existsSync(join(cwd, "bun.lockb")) || existsSync(join(cwd, "bun.lock"))) return "bun run test";
  return "npm test";
}

export async function changedFiles(cwd: string): Promise<string[]> {
  const r = await exec("git status --porcelain --untracked-files=all", { cwd, maxOut: 100_000 });
  return r.out
    .split("\n")
    .filter(Boolean)
    .map((l) => l.slice(3).trim().replace(/^"|"$/g, ""))
    .map((p) => (p.includes(" -> ") ? p.split(" -> ")[1] : p));
}

export async function fullDiff(cwd: string): Promise<string> {
  await exec("git add -A -N .", { cwd });
  const r = await exec("git diff", { cwd, maxOut: 60_000 });
  return r.out;
}

export async function checkFix(cwd: string): Promise<GateResult> {
  const reasons: string[] = [];
  const changed = await changedFiles(cwd);
  const diff = await fullDiff(cwd);
  let proof = "";

  const tests = changed.filter((f) => TEST_FILE.test(f));
  const src = changed.filter((f) => !TEST_FILE.test(f));
  if (!changed.length) reasons.push("no files changed");
  if (!tests.length) reasons.push("no regression test was added");
  if (!src.length) reasons.push("only test files changed");
  const forbidden = changed.filter((f) => FORBIDDEN_PATH.test(f));
  if (forbidden.length) reasons.push(`touches CI/config files it must not change: ${forbidden.join(", ")}`);

  const added = diff
    .split("\n")
    .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
    .map((l) => l.slice(1))
    .join("\n");
  for (const [re, why] of HIDING_PATTERNS) if (re.test(added)) reasons.push(`fix ${why}`);
  if (tests.length && !checksAValue(addedTestLines(diff)))
    reasons.push(
      "the new test doesn't check a value (only that it runs, renders or is truthy), so it would also pass if the error were hidden",
    );

  const testCmd = detectTestCommand(cwd);
  if (!testCmd) reasons.push("no test command found (set NIGHTSHIFT_TEST_CMD)");

  if (!reasons.length && testCmd) {
    // 3. the test must fail without the fix: temporarily put the original source back
    const fixed = new Map<string, string | null>();
    for (const f of src) {
      const abs = join(cwd, f);
      fixed.set(f, existsSync(abs) ? readFileSync(abs, "utf8") : null);
      let orig: Buffer | null = null;
      try {
        orig = execFileSync("git", ["show", `HEAD:${f}`], { cwd, stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        orig = null; // file is new in the fix
      }
      if (orig) writeFileSync(abs, orig);
      else if (existsSync(abs)) rmSync(abs);
    }
    const without = await exec(testCmd, { cwd, timeoutMs: 600_000, maxOut: 3000 });
    for (const [f, content] of fixed) {
      const abs = join(cwd, f);
      if (content === null) {
        if (existsSync(abs)) rmSync(abs);
      } else writeFileSync(abs, content);
    }
    if (without.code === 0) reasons.push("the new test passes even without the fix, so it does not reproduce the bug");
    else proof += `without the fix: tests FAIL (exit ${without.code})\n${tail(without.out)}\n\n`;

    // 4. the suite must pass with the fix
    if (!reasons.length) {
      const withFix = await exec(testCmd, { cwd, timeoutMs: 600_000, maxOut: 3000 });
      if (withFix.code !== 0) reasons.push(`tests fail with the fix (exit ${withFix.code})`);
      else proof += `with the fix: tests PASS\n${tail(withFix.out)}`;
    }
  }

  return { ok: reasons.length === 0, reasons, changed, diff, proof };
}

function tail(s: string, n = 15) {
  return s.trim().split("\n").slice(-n).join("\n");
}
