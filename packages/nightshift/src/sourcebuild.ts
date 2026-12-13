/**
 * Rebuilds the live commit with server source maps forced on, then maps the stack.
 * Runs in the investigate job (no secrets but the model key; it runs repo code anyway for tests).
 * Never fails the investigation: any problem just means "no mapped trace".
 */
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { exec, scrubbedEnv } from "./exec.js";
import { describeMapped, findNextDirs, mapStack } from "./sourcemap.js";

const MINIFIED = /\.next\/server\/[^\s():]+\.js:\d+:\d+/;
const CONFIGS = ["next.config.ts", "next.config.mts", "next.config.mjs", "next.config.js", "next.config.cjs"];

export function hasMinifiedFrames(stack: string) {
  return MINIFIED.test(stack);
}

/** Directories (relative to root) holding a Next.js app: a package.json that depends on next. */
export function findNextApps(root: string, depth = 3): string[] {
  const out: string[] = [];
  const walk = (dir: string, d: number) => {
    const pkg = join(dir, "package.json");
    if (existsSync(pkg)) {
      try {
        const j = JSON.parse(readFileSync(pkg, "utf8"));
        if (j.dependencies?.next || j.devDependencies?.next) out.push(relative(root, dir) || ".");
      } catch {}
    }
    if (d === 0) return;
    for (const e of safeReaddir(dir)) {
      if (e.startsWith(".") || e === "node_modules" || e === "dist" || e === "build") continue;
      const p = join(dir, e);
      if (isDir(p)) walk(p, d - 1);
    }
  };
  walk(root, depth);
  return out;
}

/**
 * Wraps the app's next config so the build writes server source maps, without editing it for real.
 * Returns an undo function.
 */
export function overlayConfig(appDir: string): () => void {
  const existing = CONFIGS.find((c) => existsSync(join(appDir, c)));
  const force = `{ ...c, experimental: { ...(c && c.experimental), serverSourceMaps: true } }`;
  if (!existing) {
    const file = join(appDir, "next.config.mjs");
    writeFileSync(file, `export default (() => { const c = {}; return ${force}; })();\n`);
    return () => rmSafe(file);
  }
  const ext = existing.slice("next.config".length); // .ts, .mjs, ...
  const moved = join(appDir, `next.config.nightshift-user${ext}`);
  renameSync(join(appDir, existing), moved);
  const isTs = ext === ".ts" || ext === ".mts";
  const userImport = `./next.config.nightshift-user${isTs ? "" : ext}`;
  const wrapper =
    ext === ".cjs"
      ? `const user = require(${JSON.stringify(userImport)});\nmodule.exports = async (phase, ctx) => { const u = user && user.default ? user.default : user; const c = typeof u === "function" ? await u(phase, ctx) : await u; return ${force}; };\n`
      : isTs
        ? `import user from ${JSON.stringify(userImport)};\nexport default async (phase: string, ctx: any) => { const u: any = user; const c: any = typeof u === "function" ? await u(phase, ctx) : await u; return ${force}; };\n`
        : `import user from ${JSON.stringify(userImport)};\nexport default async (phase, ctx) => { const c = typeof user === "function" ? await user(phase, ctx) : await user; return ${force}; };\n`;
  const wrapperFile = join(appDir, existing);
  writeFileSync(wrapperFile, wrapper);
  return () => {
    rmSafe(wrapperFile);
    renameSync(moved, join(appDir, existing));
  };
}

export interface MappedTrace {
  text: string;
  /** what happened, for logs */
  note: string;
}

/**
 * Builds the commit `sha` (default: the checkout) with source maps and maps the stack.
 * When sha differs from HEAD the checkout is switched to it for the build and switched back after
 * (installed node_modules stay put; Turbopack will not follow a symlinked node_modules elsewhere).
 * Must run on a clean working tree, before the agent touches anything.
 */
export async function mapProductionStack(
  stack: string,
  cwd: string,
  sha?: string,
  timeoutMs = 8 * 60_000,
): Promise<MappedTrace> {
  if (!hasMinifiedFrames(stack)) return { text: "", note: "trace is not minified" };

  // a build that is already there (local runs) is used as is
  let mapped = mapStack(stack, findNextDirs(cwd), cwd);
  if (mapped.some((f) => f.original)) return { text: describeMapped(mapped, cwd), note: "mapped with existing build" };

  const apps = findNextApps(cwd);
  if (!apps.length) return { text: "", note: "no Next.js app found" };

  const head = (await exec("git rev-parse HEAD", { cwd })).out.trim();
  const branch = (await exec("git symbolic-ref -q --short HEAD", { cwd })).out.trim();
  let switched = false;
  if (sha && /^[0-9a-f]{7,40}$/.test(sha) && !head.startsWith(sha)) {
    if ((await exec("git status --porcelain --untracked-files=no", { cwd })).out.trim())
      return { text: "", note: "working tree not clean" };
    if ((await exec(`git cat-file -e ${sha}^{commit}`, { cwd })).code !== 0)
      return { text: "", note: `live commit ${sha} not in history` };
    const r = await exec(`git checkout -q --detach ${sha}`, { cwd });
    if (r.code !== 0) return { text: "", note: `checkout failed: ${r.out.slice(0, 200)}` };
    switched = true;
  }

  const notes: string[] = [];
  try {
    for (const app of apps) {
      const appDir = join(cwd, app);
      const undo = overlayConfig(appDir);
      try {
        const bin = existsSync(join(appDir, "node_modules", ".bin", "next"))
          ? "node_modules/.bin/next"
          : "npx --no-install next";
        const r = await exec(`${bin} build`, {
          cwd: appDir,
          timeoutMs,
          maxOut: 3000,
          env: { ...scrubbedEnv(), NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" },
        });
        notes.push(`${app}: build exit ${r.code}${r.timedOut ? " (timed out)" : ""}`);
      } finally {
        undo();
      }
    }
    mapped = mapStack(stack, findNextDirs(cwd), cwd);
    const text = describeMapped(mapped, cwd);
    return { text, note: `${notes.join(", ")}; ${text ? "mapped" : "chunks did not match the production build"}` };
  } catch (e) {
    return { text: "", note: `source map build failed: ${e instanceof Error ? e.message : e}` };
  } finally {
    // the build output belongs to the live commit, not to what the agent will edit
    for (const d of findNextDirs(cwd)) rmSafe(d);
    if (switched) await exec(`git checkout -q ${branch || head}`, { cwd });
  }
}

function rmSafe(p: string) {
  try {
    rmSync(p, { recursive: true, force: true });
  } catch {
    try {
      unlinkSync(p);
    } catch {}
  }
}
function isDir(p: string) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}
function safeReaddir(d: string): string[] {
  try {
    return readdirSync(d);
  } catch {
    return [];
  }
}
