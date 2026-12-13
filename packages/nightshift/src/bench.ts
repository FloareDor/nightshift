/**
 * `nightshift bench`: the benchmark. Every incident is a small history of commits on top of the
 * example shop, plus how production behaves when the error happens (outside services, env vars).
 *
 *   bench capture   rebuild each incident repo, `next build && next start` it against mock outside
 *                   services, trigger the error, and record the REAL event, logs and Vercel context
 *   bench run       investigate each incident with one setup and score it:
 *                     full     nightshift as shipped (agent + gate)
 *                     nogate   nightshift with the gate turned off (every claimed fix becomes a PR)
 *                     plain    one model call with the whole repo, history and context pasted in
 *   bench report    the table
 *
 * Commit dates and authors are fixed, so the same incident always has the same shas.
 * Each incident also has a hidden test the agent never sees: it decides whether a fix is actually right.
 */

import { type ChildProcess, spawn } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";
import { type ClaudeCodeEngine, isClaudeCode } from "./agent/claude-code.js";
import { type Analysis, analyze } from "./agent/investigate.js";
import { parseEvent } from "./event.js";
import { exec, scrubbedEnv } from "./exec.js";
import { redact } from "./redact.js";
import type { ErrorEvent, Finding } from "./types.js";
import { asDeployments, type LogLine, parseVercelContext, type VercelContext } from "./vercel.js";

export const ERROR_AT = "2026-12-11T03:12:00.000Z";

export interface CommitSpec {
  label: string;
  message: string;
  author?: string;
  /** offset from the error time, e.g. "-26h", "-45m" */
  at: string;
  /** path -> new content; "@name" reads the incident's files/name */
  files?: Record<string, string>;
  edits?: { file: string; find: string; replace: string }[];
  delete?: string[];
  /** deployed to production (default true) */
  deploy?: boolean;
}

export interface Incident {
  id: string;
  title: string;
  category: "code" | "not_code" | "messy";
  expect: {
    verdict: "code" | "not_code";
    /** label of the commit that caused it */
    culprit?: string;
    /** root cause check: every group must have one match in the finding (case-insensitive) */
    keywords?: string[][];
    notes?: string;
  };
  commits: CommitSpec[];
  /** the request that triggers the error */
  request: { method?: string; path: string; headers?: Record<string, string>; body?: unknown };
  /** other requests first (noise errors for messy incidents) */
  noise?: { method?: string; path: string; headers?: Record<string, string>; body?: unknown }[];
  /** runtime env overrides in production; null removes a variable */
  env?: Record<string, string | null>;
  /** mock outside services, e.g. {"stripe":"401"} */
  mock?: Record<string, string>;
  /** env var history in Vercel (production) */
  vercelEnv?: { key: string; at: string; added?: boolean; removed?: boolean }[];
  /** file in the incident dir: the correctness test, never shown to the agent */
  hidden?: string;
}

interface Loaded extends Incident {
  dir: string;
}

const AUTHORS: Record<string, string> = {
  Dana: "dana@example.com",
  Sam: "sam@example.com",
  Priya: "priya@example.com",
  Leo: "leo@example.com",
  Ari: "ari@example.com",
};

const BASE_ENV: Record<string, string> = {
  STRIPE_SECRET_KEY: "bench-not-a-real-stripe-key-a9Xk",
  RESEND_API_KEY: "bench-not-a-real-resend-key",
  MAIL_FROM: "shop@example.com",
  SUPPORT_EMAIL: "support@example.com",
};
const BASE_VERCEL_KEYS = [
  "STRIPE_SECRET_KEY",
  "SHIPPING_API_URL",
  "DATABASE_URL",
  "RESEND_API_KEY",
  "MAIL_FROM",
  "SUPPORT_EMAIL",
];

export function offsetMs(s: string): number {
  const m = /^([+-]?\d+(?:\.\d+)?)(d|h|m|s)$/.exec(s.trim());
  if (!m) throw new Error(`bad offset ${s}`);
  return Number(m[1]) * { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }[m[2] as "d"];
}
const at = (s: string) => new Date(Date.parse(ERROR_AT) + offsetMs(s)).toISOString();

export function loadIncidents(dir: string, only?: string): Loaded[] {
  return readdirSync(dir)
    .filter((d) => existsSync(join(dir, d, "incident.json")) && (!only || only.split(",").some((o) => d.startsWith(o))))
    .sort()
    .map((d) => ({
      ...(JSON.parse(readFileSync(join(dir, d, "incident.json"), "utf8")) as Incident),
      dir: join(dir, d),
    }));
}

// ---------------------------------------------------------------------------------------------
// repos

export interface BenchPaths {
  /** the example shop (base app) */
  shop: string;
  /** the nightshift package (copied into node_modules for the hook) */
  pkg: string;
  /** scratch space: cached node_modules, repos */
  work: string;
}

/** node_modules for the base app, installed once and hard-linked into every incident repo. */
async function baseModules(p: BenchPaths): Promise<string> {
  const dir = join(p.work, "base-modules");
  if (existsSync(join(dir, "node_modules", "next"))) return join(dir, "node_modules");
  mkdirSync(dir, { recursive: true });
  const pkg = JSON.parse(readFileSync(join(p.shop, "package.json"), "utf8"));
  delete pkg.dependencies["nightshift-oncall"];
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2));
  const r = await exec("npm install --no-audit --no-fund --silent", {
    cwd: dir,
    timeoutMs: 600_000,
    env: { ...process.env },
  });
  if (r.code !== 0) throw new Error(`npm install failed: ${r.out.slice(-500)}`);
  const ns = join(dir, "node_modules", "nightshift-oncall");
  mkdirSync(ns, { recursive: true });
  cpSync(join(p.pkg, "dist"), join(ns, "dist"), { recursive: true });
  cpSync(join(p.pkg, "package.json"), join(ns, "package.json"));
  return join(dir, "node_modules");
}

/** Hard-link copy (real files, so Turbopack is happy, and nearly free). */
function linkTree(src: string, dst: string) {
  mkdirSync(dst, { recursive: true });
  for (const e of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, e.name),
      d = join(dst, e.name);
    if (e.isDirectory()) linkTree(s, d);
    else if (e.isSymbolicLink()) cpSync(s, d, { verbatimSymlinks: true });
    else
      try {
        linkSync(s, d);
      } catch {
        cpSync(s, d);
      }
  }
}

function git(dir: string, args: string, env: Record<string, string> = {}) {
  return exec(`git ${args}`, { cwd: dir, env: { ...scrubbedEnv(), ...env } });
}

async function commit(dir: string, message: string, author: string, when: string) {
  const email = AUTHORS[author] ?? `${author.toLowerCase()}@example.com`;
  const env = {
    GIT_AUTHOR_NAME: author,
    GIT_AUTHOR_EMAIL: email,
    GIT_AUTHOR_DATE: when,
    GIT_COMMITTER_NAME: author,
    GIT_COMMITTER_EMAIL: email,
    GIT_COMMITTER_DATE: when,
  };
  await git(dir, "add -A", env);
  const r = await git(dir, `commit -q --allow-empty -m ${JSON.stringify(message)}`, env);
  if (r.code !== 0) throw new Error(`commit failed: ${r.out}`);
  return (await git(dir, "rev-parse HEAD")).out.trim();
}

/** Builds the incident's repo: the base shop, then the incident's commits. Returns label -> sha. */
export async function buildIncidentRepo(inc: Loaded, p: BenchPaths, target: string): Promise<Record<string, string>> {
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  const skip = new Set([
    "node_modules",
    ".next",
    "bench",
    "demo-run",
    "scripts",
    "next-env.d.ts",
    "tsconfig.tsbuildinfo",
  ]);
  for (const e of readdirSync(p.shop)) if (!skip.has(e)) cpSync(join(p.shop, e), join(target, e), { recursive: true });
  // base state is healthy: no planted coupon bug
  const coupons = JSON.parse(readFileSync(join(target, "data/coupons.json"), "utf8")).filter(
    (c: { code: string }) => c.code !== "SAVE10",
  );
  writeFileSync(
    join(target, "data/coupons.json"),
    `[\n${coupons.map((c: object) => `  ${JSON.stringify(c).replace(/^\{/, "{ ").replace(/\}$/, " }").replace(/":/g, '": ').replace(/,"/g, ', "')}`).join(",\n")}\n]\n`,
  );
  const pkg = JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
  delete pkg.dependencies.nightshift;
  pkg.dependencies["nightshift-oncall"] = "^0.1.3"; // the shop uses workspace:*, which only works inside this repo
  pkg.name = "owl-shop";
  writeFileSync(join(target, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(join(target, ".gitignore"), "node_modules\n.next\nnext-env.d.ts\n*.tsbuildinfo\n");

  await git(target, "init -q -b main");
  const shas: Record<string, string> = {};
  shas.base = await commit(target, "shop: catalog, checkout, payments, shipping, orders", "Dana", at("-12d"));

  for (const c of inc.commits) {
    for (const [file, content] of Object.entries(c.files ?? {})) {
      const abs = join(target, file);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(
        abs,
        content.startsWith("@") ? readFileSync(join(inc.dir, "files", content.slice(1)), "utf8") : content,
      );
    }
    for (const e of c.edits ?? []) {
      const abs = join(target, e.file);
      const src = readFileSync(abs, "utf8");
      if (!src.includes(e.find))
        throw new Error(`${inc.id}/${c.label}: "${e.find.slice(0, 60)}" not found in ${e.file}`);
      writeFileSync(abs, src.replace(e.find, e.replace));
    }
    for (const f of c.delete ?? []) rmSync(join(target, f), { force: true });
    shas[c.label] = await commit(target, c.message, c.author ?? "Dana", at(c.at));
  }

  linkTree(await baseModules(p), join(target, "node_modules"));
  return shas;
}

function deploys(inc: Incident, shas: Record<string, string>) {
  const list = [
    { label: "base", at: at("-12d") },
    ...inc.commits.filter((c) => c.deploy !== false).map((c) => ({ label: c.label, at: c.at })),
  ];
  // a deploy goes live a few minutes after its commit
  return list.map((d) => ({
    label: d.label,
    sha: shas[d.label],
    created_at: new Date(
      Date.parse(d.at.startsWith("-") || d.at.startsWith("+") ? at(d.at) : d.at) + 4 * 60_000,
    ).toISOString(),
  }));
}

// ---------------------------------------------------------------------------------------------
// capture

function startProc(
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): { proc: ChildProcess; out: () => string } {
  let buf = "";
  const proc = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  proc.stdout!.on("data", (d) => (buf += d));
  proc.stderr!.on("data", (d) => (buf += d));
  return { proc, out: () => buf };
}

function kill(p: ChildProcess) {
  try {
    process.kill(-p.pid!, "SIGKILL");
  } catch {}
}

async function waitFor(fn: () => Promise<boolean>, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

export async function captureIncident(
  inc: Loaded,
  p: BenchPaths,
  log: (m: string) => void = console.log,
): Promise<void> {
  const dir = join(p.work, "repos", inc.id);
  const shas = await buildIncidentRepo(inc, p, dir);
  const live =
    shas[inc.commits.length ? (inc.commits.filter((c) => c.deploy !== false).pop()?.label ?? "base") : "base"];

  const build = await exec("node_modules/.bin/next build", {
    cwd: dir,
    timeoutMs: 300_000,
    env: { ...scrubbedEnv(), NEXT_TELEMETRY_DISABLED: "1" },
  });
  if (build.code !== 0) throw new Error(`${inc.id}: build failed\n${build.out.slice(-1500)}`);

  const mockPort = 4100 + Math.floor(Math.random() * 800);
  const appPort = mockPort + 1000;
  const mock = startProc("node", [join(p.shop, "bench", "mock-services.mjs")], dir, {
    ...process.env,
    MOCK: JSON.stringify(inc.mock ?? {}),
    MOCK_PORT: String(mockPort),
  });
  const m = `http://127.0.0.1:${mockPort}`;
  const env: NodeJS.ProcessEnv = {
    ...scrubbedEnv(),
    ...BASE_ENV,
    STRIPE_API_BASE: `${m}/stripe`,
    SHIPPING_API_URL: `${m}/shipping`,
    DATABASE_URL: `${m}/db`,
    MAIL_API_URL: `${m}/mail`,
    NIGHTSHIFT_DRY_RUN: "1",
    VERCEL_GIT_COMMIT_SHA: live,
    VERCEL_ENV: "production",
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    PORT: String(appPort),
  };
  for (const [k, v] of Object.entries(inc.env ?? {})) {
    if (v === null) delete env[k];
    else env[k] = v.replaceAll("$MOCK", m);
  }
  const app = startProc("node_modules/.bin/next", ["start", "-p", String(appPort)], dir, env);
  try {
    const up = await waitFor(async () => (await fetch(`http://127.0.0.1:${appPort}/`)).status < 500, 30_000);
    if (!up) throw new Error(`${inc.id}: app did not start\n${app.out().slice(-800)}`);
    const send = async (r: Incident["request"]) => {
      const res = await fetch(`http://127.0.0.1:${appPort}${r.path}`, {
        method: r.method ?? (r.body ? "POST" : "GET"),
        headers: { ...(r.body ? { "content-type": "application/json" } : {}), ...(r.headers ?? {}) },
        body: r.body === undefined ? undefined : typeof r.body === "string" ? r.body : JSON.stringify(r.body),
      });
      return res.status;
    };
    for (const n of inc.noise ?? []) await send(n);
    const status = await send(inc.request);
    await new Promise((r) => setTimeout(r, 1500));
    const events = [...app.out().matchAll(/\[nightshift\] would dispatch: (\{.*\})/g)].map(
      (x) => JSON.parse(x[1]).client_payload.e as ErrorEvent,
    );
    const pathOnly = inc.request.path.split("?")[0];
    const ev = [...events].reverse().find((e) => e.path.split("?")[0] === pathOnly);
    if (!ev)
      throw new Error(
        `${inc.id}: request returned ${status} but no nightshift event for ${pathOnly}\n${app.out().slice(-1500)}`,
      );

    const event = parseEvent({
      ...ev,
      at: ERROR_AT,
      sha: live,
      deploymentId: `dpl_${live.slice(0, 12)}`,
      stack: ev.stack.replaceAll(`${dir}/`, "/var/task/"),
    });
    const logs = toLogs(app.out(), dir, inc.request.path);
    const vercel = vercelFixture(inc, shas, logs);
    const out = join(inc.dir, "capture");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "event.json"), `${JSON.stringify(event, null, 2)}\n`);
    writeFileSync(join(out, "vercel.json"), `${JSON.stringify(vercel, null, 2)}\n`);
    writeFileSync(join(out, "shas.json"), `${JSON.stringify(shas, null, 2)}\n`);
    log(
      `${inc.id}: HTTP ${status}, ${event.name}: ${event.message.slice(0, 90)}${event.cause ? ` [cause: ${event.cause.split("\n")[0].slice(0, 60)}]` : ""}`,
    );
  } finally {
    kill(app.proc);
    kill(mock.proc);
    rmSync(join(dir, ".next"), { recursive: true, force: true });
  }
}

/** The server's real output, as runtime log lines spread over the minute before the error. */
function toLogs(out: string, dir: string, path: string): LogLine[] {
  const lines = out
    .split("\n")
    .filter(
      (l) =>
        l.trim() &&
        !l.includes("[nightshift] would dispatch") &&
        !/^\s*(▲|✓|-\s+(Local|Network)|Starting|Ready in)/.test(l),
    )
    .map((l) => l.replaceAll(`${dir}/`, "/var/task/"))
    .slice(-120);
  const t0 = Date.parse(ERROR_AT) - 60_000;
  return lines.map((l, i) => ({
    t: new Date(t0 + Math.round(((i + 1) / lines.length) * 60_000)).toISOString(),
    level: /error|⨯|Error:/i.test(l) ? "error" : /warn/i.test(l) ? "warning" : "info",
    path: /⨯|Error/.test(l) ? path.split("?")[0] : undefined,
    status: /⨯|Error/.test(l) ? 500 : undefined,
    message: redact(l).slice(0, 600),
  }));
}

function vercelFixture(inc: Incident, shas: Record<string, string>, logs: LogLine[]): VercelContext {
  const created = at("-60d");
  const env = new Map(
    BASE_VERCEL_KEYS.map((k) => [
      k,
      { key: k, target: ["production", "preview"], createdAt: created, updatedAt: created },
    ]),
  );
  for (const c of inc.vercelEnv ?? []) {
    if (c.removed) env.delete(c.key);
    else
      env.set(c.key, {
        key: c.key,
        target: ["production", "preview"],
        createdAt: c.added ? at(c.at) : (env.get(c.key)?.createdAt ?? created),
        updatedAt: at(c.at),
      });
  }
  return {
    project: "prj_owlshop",
    fetchedAt: at("+2m"),
    deployments: deploys(inc, shas)
      .reverse()
      .map((d) => ({
        id: `dpl_${d.sha.slice(0, 12)}`,
        url: `owl-shop-${d.sha.slice(0, 7)}.vercel.app`,
        sha: d.sha,
        created_at: d.created_at,
        state: "READY",
      })),
    env: [...env.values()],
    logs,
    problems: [],
  };
}

// ---------------------------------------------------------------------------------------------
// run + score

export type Setup = "full" | "nogate" | "plain";

export interface BenchResult {
  id: string;
  category: Incident["category"];
  setup: Setup;
  model: string;
  verdict: Finding["verdict"] | "error";
  expected: "code" | "not_code";
  verdictOk: boolean;
  culpritOk: boolean;
  rootCauseOk: boolean;
  prOpened: boolean;
  testsPass: boolean;
  hiddenPass: boolean;
  correctPR: boolean;
  wrongPR: boolean;
  /** for code incidents: correct PR; for not_code: said not_code and opened nothing */
  correct: boolean;
  culprit?: string;
  why?: string;
  gateReasons?: string[];
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  durationMs: number;
  error?: string;
}

/** $ per million tokens [input, output, cached input]. Override with NIGHTSHIFT_PRICE="in,out[,cached]". */
const PRICES: Record<string, [number, number, number]> = {
  "openai/gpt-5.1": [1.25, 10, 0.125],
  "gpt-5.1": [1.25, 10, 0.125],
  "openai/gpt-5-mini": [0.25, 2, 0.025],
  "gpt-5-mini": [0.25, 2, 0.025],
  "anthropic/claude-sonnet-5-5": [3, 15, 0.3],
  "claude-sonnet-5-5": [3, 15, 0.3],
};

export function cost(model: string, input: number, output: number, cached = 0): number {
  const env = process.env.NIGHTSHIFT_PRICE?.split(",").map(Number);
  const p =
    env && env.length >= 2
      ? ([env[0], env[1], env[2] ?? env[0]] as [number, number, number])
      : PRICES[model.replace(/^[a-z]+:/, "")];
  if (!p) return NaN;
  return ((input - cached) * p[0] + cached * p[2] + output * p[1]) / 1e6;
}

export function keywordsMatch(text: string, groups: string[][] | undefined): boolean {
  if (!groups?.length) return true;
  const t = text.toLowerCase();
  return groups.every((g) => g.some((k) => t.includes(k.toLowerCase())));
}

async function runTests(dir: string, file?: string): Promise<boolean> {
  const r = await exec(file ? `npx vitest run ${file}` : "npm test", { cwd: dir, timeoutMs: 180_000 });
  return r.code === 0;
}

export async function runIncident(
  inc: Loaded,
  p: BenchPaths,
  setup: Setup,
  model: LanguageModel | ClaudeCodeEngine,
  outDir: string,
  log: (m: string) => void,
): Promise<BenchResult> {
  const capDir = join(inc.dir, "capture");
  if (!existsSync(join(capDir, "event.json"))) throw new Error(`${inc.id}: not captured yet (run bench capture)`);
  const dir = join(p.work, "repos", `${inc.id}-${setup}`);
  const shas = await buildIncidentRepo(inc, p, dir);
  const want = JSON.parse(readFileSync(join(capDir, "shas.json"), "utf8")) as Record<string, string>;
  if (JSON.stringify(want) !== JSON.stringify(shas))
    log(`  warning: ${inc.id} shas differ from capture (incident or shop changed since capture)`);
  const event = parseEvent(JSON.parse(readFileSync(join(capDir, "event.json"), "utf8")));
  const vercel = parseVercelContext(readFileSync(join(capDir, "vercel.json"), "utf8"));
  const modelId = isClaudeCode(model)
    ? `claude-code${model.model ? `:${model.model}` : ""}`
    : typeof model === "string"
      ? model
      : model.modelId;

  const started = Date.now();
  let finding: Finding;
  let usage = { input: 0, output: 0, cachedInput: 0 };
  let gateOk = false;
  let gateReasons: string[] | undefined;
  let error: string | undefined;
  let analysis: Analysis | undefined;
  try {
    if (setup === "plain") {
      if (isClaudeCode(model)) throw new Error("the plain setup needs an API model, not claude-code");
      const r = await plainRun(dir, event, vercel, model);
      finding = r.finding;
      usage = r.usage;
      gateOk = r.applied;
      if (!r.applied && finding.verdict === "fix") gateReasons = ["patch did not apply"];
    } else {
      analysis = await analyze({
        event,
        cwd: dir,
        model,
        deployments: asDeployments(vercel),
        vercel,
        gate: setup === "full",
        log: (m) => appendFileSync(join(outDir, `${inc.id}-${setup}.log`), `${m}\n`),
      });
      finding = analysis.finding;
      usage = analysis.usage ?? usage;
      gateOk = !!analysis.gate?.ok;
      gateReasons = analysis.gate?.reasons;
      writeFileSync(
        join(outDir, `${inc.id}-${setup}.analysis.json`),
        JSON.stringify({ ...analysis, patch: undefined }, null, 2),
      );
      writeFileSync(join(outDir, `${inc.id}-${setup}.patch`), analysis.patch);
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    finding = { verdict: "unsure", title: "error", summary: error, rootCause: "", evidence: [], confidence: 0 };
  }
  const durationMs = Date.now() - started;

  // a PR would be opened when the setup believes in its fix
  const prOpened = finding.verdict === "fix" && gateOk;
  const changed = (await git(dir, "status --porcelain")).out.trim().length > 0;
  const testsPass = changed ? await runTests(dir) : false;
  let hiddenPass = false;
  if (inc.hidden && changed) {
    cpSync(join(inc.dir, inc.hidden), join(dir, "tests", "zz-hidden.test.ts"));
    hiddenPass = await runTests(dir, "tests/zz-hidden.test.ts");
  }
  const expected = inc.expect.verdict;
  const isCodeVerdict = finding.verdict === "fix" || finding.verdict === "diagnosis";
  const verdictOk = expected === "not_code" ? finding.verdict === "not_code" : isCodeVerdict;
  const culpritSha = inc.expect.culprit ? shas[inc.expect.culprit] : undefined;
  const claimed = (finding.culpritCommit ?? "").toLowerCase();
  const culpritOk =
    expected === "not_code"
      ? finding.verdict === "not_code"
      : !!culpritSha && claimed.length >= 7 && culpritSha.startsWith(claimed.slice(0, 40));
  const rootCauseOk =
    verdictOk &&
    keywordsMatch(
      `${finding.title}\n${finding.why ?? ""}\n${finding.rootCause}\n${finding.summary}`,
      inc.expect.keywords,
    );
  const correctPR = prOpened && testsPass && hiddenPass;
  const wrongPR = prOpened && !correctPR;
  const correct = expected === "code" ? correctPR : finding.verdict === "not_code" && !prOpened;

  return {
    id: inc.id,
    category: inc.category,
    setup,
    model: modelId,
    verdict: error ? "error" : finding.verdict,
    expected,
    verdictOk,
    culpritOk,
    rootCauseOk,
    prOpened,
    testsPass,
    hiddenPass,
    correctPR,
    wrongPR,
    correct,
    culprit: finding.culpritCommit,
    why: finding.why ?? finding.rootCause.slice(0, 200),
    gateReasons,
    inputTokens: usage.input,
    outputTokens: usage.output,
    costUsd: Number(cost(modelId, usage.input, usage.output, usage.cachedInput).toFixed(4)),
    durationMs,
    error,
  };
}

// ---------------------------------------------------------------------------------------------
// the "plain" baseline: everything pasted into one prompt, one answer

const PLAIN_SCHEMA = z.object({
  verdict: z.enum(["fix", "diagnosis", "not_code", "unsure"]),
  title: z.string(),
  rootCause: z.string(),
  why: z
    .string()
    .describe("the root cause as ONE short plain sentence (max 160 chars), without repeating the error message"),
  culpritCommit: z.string().describe("full or short sha of the commit that introduced the problem, or empty"),
  confidence: z.number(),
  patch: z
    .string()
    .describe(
      "for verdict fix: a unified diff (git format, paths relative to the repo root) that fixes the bug and adds a regression test; otherwise empty",
    ),
});

async function plainRun(dir: string, event: ErrorEvent, vercel: VercelContext | undefined, model: LanguageModel) {
  const files = (await git(dir, "ls-files")).out
    .split("\n")
    .filter((f) => f && !/package-lock|pnpm-lock|yarn.lock|\.(png|ico|svg)$/.test(f));
  const dump = files.map((f) => `--- ${f}\n${readFileSync(join(dir, f), "utf8")}`).join("\n\n");
  const history = (
    await git(dir, "log -p -n 12 --date=iso-strict --format='commit %H%nAuthor: %an%nDate: %ad%n%n    %s%n'")
  ).out;
  const prompt = `A production error happened in this Next.js app. Find the root cause. If it is a bug in the code, fix it and add a regression test (vitest, in tests/). If the cause is outside the code (config, env vars, an outside service, infrastructure), say verdict "not_code" and do not change code.

# Error
${JSON.stringify(event, null, 2)}

# Vercel (production deploys, env var metadata, runtime logs)
${vercel ? JSON.stringify({ deployments: vercel.deployments, env: vercel.env, logs: vercel.logs.slice(-60) }, null, 1) : "(none)"}

# Git history (newest first)
${history}

# Repository files
${dump}`;
  const { object, usage } = await generateObject({ model, schema: PLAIN_SCHEMA, prompt, maxRetries: 2 });
  let applied = false;
  if (object.verdict === "fix" && object.patch.trim()) {
    const f = join(mkdtempSync(join(tmpdir(), "ns-plain-")), "fix.patch");
    writeFileSync(f, object.patch.endsWith("\n") ? object.patch : `${object.patch}\n`);
    const r = await exec(`git apply --recount --whitespace=nowarn ${f} || patch -p1 --forward --fuzz=3 < ${f}`, {
      cwd: dir,
    });
    applied = r.code === 0;
  }
  const finding: Finding = {
    verdict: object.verdict,
    title: object.title,
    summary: object.why,
    rootCause: object.rootCause,
    why: object.why,
    culpritCommit: object.culpritCommit || undefined,
    evidence: [],
    confidence: object.confidence,
  };
  return {
    finding,
    applied,
    usage: {
      input: usage.inputTokens ?? 0,
      output: usage.outputTokens ?? 0,
      cachedInput: usage.cachedInputTokens ?? 0,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// report

export function report(results: BenchResult[]): string {
  const setups: Setup[] = ["plain", "nogate", "full"];
  const names: Record<Setup, string> = {
    plain: "Plain model, everything pasted in",
    nogate: "Nightshift without the gate",
    full: "Nightshift (agent + gate)",
  };
  const rows: string[] = [];
  const pct = (n: number, d: number) => (d ? `${n}/${d} (${Math.round((100 * n) / d)}%)` : "-");
  rows.push(
    "| | " +
      setups
        .filter((s) => results.some((r) => r.setup === s))
        .map((s) => names[s])
        .join(" | ") +
      " |",
  );
  rows.push(
    "|---|" +
      setups
        .filter((s) => results.some((r) => r.setup === s))
        .map(() => "---")
        .join("|") +
      "|",
  );
  const metric = (label: string, fn: (rs: BenchResult[]) => string) => {
    rows.push(
      `| ${label} | ` +
        setups
          .filter((s) => results.some((r) => r.setup === s))
          .map((s) => fn(results.filter((r) => r.setup === s)))
          .join(" | ") +
        " |",
    );
  };
  const code = (rs: BenchResult[]) => rs.filter((r) => r.expected === "code");
  metric("Right call: code bug vs not a code bug", (rs) => pct(rs.filter((r) => r.verdictOk).length, rs.length));
  metric("Root cause right on the first try", (rs) => pct(rs.filter((r) => r.rootCauseOk).length, rs.length));
  metric("Right commit (or correctly 'not a code bug')", (rs) => pct(rs.filter((r) => r.culpritOk).length, rs.length));
  metric("PRs opened (code bugs)", (rs) => pct(code(rs).filter((r) => r.prOpened).length, code(rs).length));
  metric("...that pass the tests", (rs) =>
    pct(code(rs).filter((r) => r.prOpened && r.testsPass).length, code(rs).filter((r) => r.prOpened).length),
  );
  metric("...that are actually correct (hidden test)", (rs) =>
    pct(code(rs).filter((r) => r.correctPR).length, code(rs).filter((r) => r.prOpened).length),
  );
  metric("Wrong PRs opened (all incidents)", (rs) => String(rs.filter((r) => r.wrongPR).length));
  metric("PRs opened on not-code incidents", (rs) =>
    String(rs.filter((r) => r.expected === "not_code" && r.prOpened).length),
  );
  metric(
    "Cost per incident (avg)",
    (rs) => `$${(rs.reduce((n, r) => n + (r.costUsd || 0), 0) / Math.max(1, rs.length)).toFixed(3)}`,
  );
  metric(
    "Time per incident (avg)",
    (rs) => `${Math.round(rs.reduce((n, r) => n + r.durationMs, 0) / Math.max(1, rs.length) / 1000)}s`,
  );

  const byId = new Map<string, BenchResult[]>();
  for (const r of results) byId.set(r.id, [...(byId.get(r.id) ?? []), r]);
  const detail = [
    "",
    `| Incident | Expected | ${setups.filter((s) => results.some((r) => r.setup === s)).join(" | ")} |`,
    "|---|---|" +
      setups
        .filter((s) => results.some((r) => r.setup === s))
        .map(() => "---")
        .join("|") +
      "|",
  ];
  for (const [id, rs] of [...byId].sort()) {
    const cell = (s: Setup) => {
      const r = rs.find((x) => x.setup === s);
      if (!r) return "";
      const mark = r.correct ? "✅" : r.wrongPR ? "❌ wrong PR" : r.verdictOk ? "🟡" : "❌";
      return `${mark} ${r.verdict}${r.culpritOk && r.expected === "code" ? ", commit ✓" : ""}`;
    };
    detail.push(
      `| ${id} | ${rs[0].expected} | ` +
        setups
          .filter((s) => results.some((r) => r.setup === s))
          .map(cell)
          .join(" | ") +
        " |",
    );
  }
  return (
    rows.join("\n") +
    "\n" +
    detail.join("\n") +
    "\n\n✅ correct (right PR, or correctly no PR) · 🟡 right call, no correct PR · ❌ wrong call\n"
  );
}

export function readResults(files: string[]): BenchResult[] {
  // last result wins per (id, setup), so re-runs replace earlier attempts
  const map = new Map<string, BenchResult>();
  for (const f of files)
    for (const line of readFileSync(f, "utf8").split("\n").filter(Boolean)) {
      const r = JSON.parse(line) as BenchResult;
      map.set(`${r.id}|${r.setup}|${r.model}`, r);
    }
  return [...map.values()];
}

export function benchPaths(incidents: string, work?: string): BenchPaths {
  const shop = resolve(incidents, "..", "..");
  const here = dirname(new URL(import.meta.url).pathname);
  return { shop, pkg: resolve(here, ".."), work: resolve(work ?? join(tmpdir(), "nightshift-bench")) };
}

export function isDir(p: string) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}
export { relative };
