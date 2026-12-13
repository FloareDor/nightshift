/**
 * `npx nightshift-oncall init`: sets up nightshift in a Next.js repo.
 *
 *   1. finds the Next.js app (root or monorepo package), checks it is Next 15+
 *   2. installs nightshift with the repo's package manager
 *   3. writes instrumentation.ts (or appends to yours) and the workflow
 *   4. makes sure there is a test command (offers Vitest), since fixes are proven with a test
 *   5. with the gh CLI: model key secret, model variable, Slack webhook, Vercel ids, and the
 *      "Actions can open PRs" setting. With the vercel CLI: the dispatch token in production env
 *
 * Every step that needs a CLI that is missing becomes a printed instruction instead.
 * Secrets go from a hidden prompt straight to `gh secret set` / `vercel env add` on stdin:
 * never into argv, files or logs.
 */
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { findNextApps } from "./sourcebuild.js";

export interface RunResult {
  code: number;
  out: string;
}

export interface InitIO {
  log(msg: string): void;
  /** Ask a question. `secret` hides the input. Returns "" when non-interactive. */
  ask(question: string, opts?: { secret?: boolean; def?: string }): Promise<string>;
  /** Run a program (no shell). `input` goes to stdin (how secrets are passed). */
  run(cmd: string, args: string[], opts?: { cwd?: string; input?: string }): Promise<RunResult>;
}

export interface InitOptions {
  cwd: string;
  io: InitIO;
  /** accept defaults, never prompt (CI, scripts) */
  yes?: boolean;
  force?: boolean;
  /** don't install packages */
  skipInstall?: boolean;
  /** package spec to install, default nightshift-oncall@0 */
  pkg?: string;
  /** the workflow template */
  template: string;
  /** which app, in a monorepo (path relative to cwd) */
  app?: string;
}

/** Monorepos: the app linked to Vercel, else one called web/app/site..., else the first. */
export function pickApp(cwd: string, apps: string[]): string {
  const linked = apps.find((a) => existsSync(join(cwd, a, ".vercel", "project.json")));
  if (linked) return linked;
  const named = ["web", "app", "www", "site", "frontend", "dashboard", "platform"];
  for (const n of named) {
    const hit = apps.find((a) => a.split("/").pop() === n);
    if (hit) return hit;
  }
  return apps[0];
}

export interface InitReport {
  app: string;
  repo?: string;
  done: string[];
  todo: string[];
}

type PM = "pnpm" | "yarn" | "bun" | "npm";

const MODEL_DEFAULTS: Record<string, { secret: string; model: string }> = {
  anthropic: { secret: "ANTHROPIC_API_KEY", model: "anthropic:claude-sonnet-5-5" },
  openai: { secret: "OPENAI_API_KEY", model: "openai:gpt-5.1" },
  gateway: { secret: "AI_GATEWAY_API_KEY", model: "gateway:anthropic/claude-sonnet-5-5" },
  // your Claude plan: a token from `claude setup-token`, used by the official Claude Code CLI
  "claude-code": { secret: "CLAUDE_CODE_OAUTH_TOKEN", model: "claude-code" },
};

const MODEL_ID = /^((anthropic|openai|gateway):[A-Za-z0-9._/-]{2,80}|claude-code(:[A-Za-z0-9._-]{2,80})?)$/;

export function looksLikeKey(v: string): boolean {
  return v.length >= 20 && !/\s/.test(v);
}

/** Key-shaped strings: known prefixes, or long runs of random-looking characters. */
export function looksLikeSecret(v: string): boolean {
  return /\b(sk-|sk_|vck_|vcp_|ghp_|github_pat_|xox)/.test(v) || /[A-Za-z0-9_-]{32,}/.test(v);
}

export function providerForKey(key: string): keyof typeof MODEL_DEFAULTS {
  if (key.startsWith("sk-ant-oat")) return "claude-code";
  if (key.startsWith("sk-ant-")) return "anthropic";
  if (key.startsWith("sk-")) return "openai";
  return "gateway";
}

export function nextMajor(range: string | undefined): number | undefined {
  if (!range) return undefined;
  if (/^(latest|canary|rc|next)$/.test(range)) return 99;
  const m = /(\d+)/.exec(range);
  return m ? Number(m[1]) : undefined;
}

export function detectPM(dirs: string[]): PM {
  for (const d of dirs) {
    if (existsSync(join(d, "pnpm-lock.yaml"))) return "pnpm";
    if (existsSync(join(d, "yarn.lock"))) return "yarn";
    if (existsSync(join(d, "bun.lock")) || existsSync(join(d, "bun.lockb"))) return "bun";
    if (existsSync(join(d, "package-lock.json"))) return "npm";
  }
  return "npm";
}

export function addCommand(pm: PM, pkgs: string[], dev = false): [string, string[]] {
  switch (pm) {
    case "pnpm":
      return ["pnpm", ["add", ...(dev ? ["-D"] : []), ...pkgs]];
    case "yarn":
      return ["yarn", ["add", ...(dev ? ["-D"] : []), ...pkgs]];
    case "bun":
      return ["bun", ["add", ...(dev ? ["-d"] : []), ...pkgs]];
    default:
      return ["npm", ["install", ...(dev ? ["-D"] : []), ...pkgs]];
  }
}

const HOOK = `import { nightshift } from "nightshift-oncall/next";

// Server errors go to nightshift: grouped, secrets stripped, one GitHub dispatch per new error.
export const onRequestError = nightshift();
`;

/** Writes or extends instrumentation.ts. Returns what happened. */
export function writeInstrumentation(
  appDir: string,
  ts: boolean,
): { file: string; action: "created" | "appended" | "present" | "manual" } {
  const base =
    existsSync(join(appDir, "src", "app")) || existsSync(join(appDir, "src", "pages")) ? join(appDir, "src") : appDir;
  const candidates = ["instrumentation.ts", "instrumentation.js", "instrumentation.mjs"].map((f) => join(base, f));
  const existing = candidates.find((f) => existsSync(f));
  if (!existing) {
    const file = join(base, ts ? "instrumentation.ts" : "instrumentation.js");
    writeFileSync(file, HOOK);
    return { file, action: "created" };
  }
  const src = readFileSync(existing, "utf8");
  if (src.includes("nightshift-oncall/next")) return { file: existing, action: "present" };
  if (/\bonRequestError\b/.test(src)) return { file: existing, action: "manual" };
  writeFileSync(
    existing,
    `import { nightshift } from "nightshift-oncall/next";\n${src.replace(/\s*$/, "\n")}\n// Server errors go to nightshift: grouped, secrets stripped, one GitHub dispatch per new error.\nexport const onRequestError = nightshift();\n`,
  );
  return { file: existing, action: "appended" };
}

/** Vitest config that understands the "@/..." alias create-next-app sets up. */
export function vitestConfig(appDir: string): string {
  let alias = "";
  try {
    const tsconfig = readFileSync(join(appDir, "tsconfig.json"), "utf8");
    const m = /"@\/\*"\s*:\s*\[\s*"\.?\/?([^"*]*)\*"/.exec(tsconfig);
    if (m)
      alias = `\n  resolve: { alias: { "@": fileURLToPath(new URL("./${m[1].replace(/\/$/, "")}", import.meta.url)) } },`;
  } catch {}
  return `import { defineConfig } from "vitest/config";${alias ? '\nimport { fileURLToPath } from "node:url";' : ""}

// Added by nightshift init: fixes are only proposed with a regression test that fails before and passes after.
export default defineConfig({${alias}
  test: { exclude: ["**/node_modules/**", "**/.next/**", "**/e2e/**"] },
});
`;
}

export async function init(o: InitOptions): Promise<InitReport> {
  const { io } = o;
  const done: string[] = [];
  const todo: string[] = [];
  const ask = (q: string, opts?: { secret?: boolean; def?: string }) =>
    o.yes ? Promise.resolve(opts?.def ?? "") : io.ask(q, opts);
  const yesNo = async (q: string, def = true) => {
    const a = (await ask(`${q} ${def ? "[Y/n]" : "[y/N]"}`, { def: def ? "y" : "n" })).trim().toLowerCase();
    return a ? a.startsWith("y") : def;
  };

  // 1. where is the app
  const gitTop = (await io.run("git", ["rev-parse", "--show-toplevel"], { cwd: o.cwd })).out.trim();
  const root = gitTop && existsSync(gitTop) ? gitTop : o.cwd;
  if (!gitTop)
    todo.push(
      "This folder is not a git repository yet: `git init`, push it to GitHub, then run init again for the GitHub steps.",
    );
  let apps = findNextApps(o.cwd);
  if (!apps.length && o.cwd !== root) apps = findNextApps(root).map((a) => relative(o.cwd, join(root, a)) || ".");
  if (!apps.length) throw new Error("no Next.js app found (looked for a package.json with next in its dependencies)");
  let app =
    o.app && apps.includes(o.app.replace(/^\.\/|\/$/g, "")) ? o.app.replace(/^\.\/|\/$/g, "") : pickApp(o.cwd, apps);
  if (apps.length > 1 && !o.app) {
    const pick = (
      await ask(`Found ${apps.length} Next.js apps: ${apps.join(", ")}. Which one is in production? [${app}]`, {
        def: app,
      })
    ).trim();
    if (apps.includes(pick)) app = pick;
  }
  const appDir = join(o.cwd, app);
  const appRel = relative(root, appDir) || ".";
  const pkgJson = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8"));
  const major = nextMajor(pkgJson.dependencies?.next ?? pkgJson.devDependencies?.next);
  io.log(`Next.js app: ${appRel === "." ? "repo root" : appRel}${major && major < 99 ? ` (next ${major})` : ""}`);
  if (major !== undefined && major < 15)
    todo.push(
      `Upgrade to Next.js 15 or later: onRequestError (what nightshift hooks into) needs it. This app is on ${major}.`,
    );

  const pm = detectPM([appDir, root]);
  const ts = existsSync(join(appDir, "tsconfig.json"));

  // 2. install
  const deps = { ...pkgJson.dependencies, ...pkgJson.devDependencies };
  if (deps["nightshift-oncall"]) done.push("nightshift-oncall is already a dependency");
  else if (o.skipInstall)
    todo.push(
      `Install it: ${addCommand(pm, [o.pkg ?? "nightshift-oncall@0"])
        .flat()
        .join(" ")}`,
    );
  else {
    const [cmd, args] = addCommand(pm, [o.pkg ?? "nightshift-oncall@0"]);
    io.log(`installing: ${cmd} ${args.join(" ")}`);
    const r = await io.run(cmd, args, { cwd: appDir });
    if (r.code === 0) done.push(`installed nightshift (${pm})`);
    else todo.push(`Install failed (${cmd} ${args.join(" ")}): ${r.out.trim().split("\n").slice(-3).join(" ")}`);
  }

  // 3. hook + workflow
  const hook = writeInstrumentation(appDir, ts);
  const hookRel = relative(root, hook.file);
  if (hook.action === "created") done.push(`wrote ${hookRel}`);
  else if (hook.action === "appended") done.push(`added the hook to ${hookRel}`);
  else if (hook.action === "present") done.push(`${hookRel} already has the hook`);
  else
    todo.push(
      `${hookRel} already exports onRequestError. Call nightshift from it:\n     import { nightshift } from "nightshift-oncall/next";\n     const report = nightshift();\n     export async function onRequestError(...args) { await report(...args); /* your code */ }`,
    );

  const wf = join(root, ".github", "workflows", "nightshift.yml");
  if (existsSync(wf) && !o.force) done.push(".github/workflows/nightshift.yml already exists (--force to overwrite)");
  else {
    mkdirSync(dirname(wf), { recursive: true });
    writeFileSync(wf, o.template);
    done.push("wrote .github/workflows/nightshift.yml");
  }

  // 4. a test command, or the gate can never pass
  let testCmd: string | undefined;
  const hasTest = pkgJson.scripts?.test && !/no test specified/.test(pkgJson.scripts.test);
  if (!hasTest) {
    if (
      await yesNo(
        "No test script found. Nightshift only opens a PR when a new test fails before the fix and passes after. Add Vitest?",
      )
    ) {
      if (!o.skipInstall) {
        const [cmd, args] = addCommand(pm, ["vitest@3"], true);
        io.log(`installing: ${cmd} ${args.join(" ")}`);
        let r = await io.run(cmd, args, { cwd: appDir });
        if (r.code !== 0 && pm === "pnpm" && /approve-builds/.test(r.out) && allowEsbuild(root)) {
          done.push("allowed esbuild's install script in pnpm-workspace.yaml (Vitest needs it)");
          r = await io.run("pnpm", ["install"], { cwd: root });
        }
        if (r.code !== 0) todo.push(`Vitest install failed: ${r.out.trim().split("\n").slice(-2).join(" ")}`);
      } else todo.push(`Install Vitest: ${addCommand(pm, ["vitest@3"], true).flat().join(" ")}`);
      const fresh = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8"));
      fresh.scripts = { ...fresh.scripts, test: "vitest run --passWithNoTests" };
      writeFileSync(join(appDir, "package.json"), `${JSON.stringify(fresh, null, 2)}\n`);
      if (
        !["vitest.config.ts", "vitest.config.mts", "vitest.config.js", "vitest.config.mjs"].some((f) =>
          existsSync(join(appDir, f)),
        )
      ) {
        writeFileSync(join(appDir, ts ? "vitest.config.mts" : "vitest.config.mjs"), vitestConfig(appDir));
      }
      done.push('added Vitest and a "test" script');
    } else
      todo.push(
        "Add a test script (or set the repo variable NIGHTSHIFT_TEST_CMD); without one nightshift can diagnose but never opens PRs.",
      );
  }
  if (appRel !== ".")
    testCmd = `cd ${appRel} && ${pm === "npm" ? "npm test" : pm === "bun" ? "bun run test" : `${pm} test`}`;

  // 5. GitHub settings through gh
  const repo = await detectRepo(io, root);
  const ghOk = !!repo && (await io.run("gh", ["auth", "status"], { cwd: root })).code === 0;
  const vars: Record<string, string> = {};
  if (testCmd) vars.NIGHTSHIFT_TEST_CMD = testCmd;
  const vercelProject = readVercelProject(appDir) ?? readVercelProject(root);
  if (vercelProject) {
    vars.VERCEL_PROJECT_ID = vercelProject.projectId;
    if (vercelProject.orgId?.startsWith("team_")) vars.VERCEL_TEAM_ID = vercelProject.orgId;
  }

  if (!ghOk) {
    todo.push(
      `In GitHub (${repo ?? "your repo"}) > Settings > Secrets and variables > Actions:\n` +
        `     secret ANTHROPIC_API_KEY, OPENAI_API_KEY or AI_GATEWAY_API_KEY (bring your own key),\n` +
        `       or CLAUDE_CODE_OAUTH_TOKEN to use your Claude plan (run \`claude setup-token\` to get one)\n` +
        `     variable NIGHTSHIFT_MODEL, e.g. anthropic:claude-sonnet-5-5 / openai:gpt-5.1 / gateway:<provider>/<model> / claude-code\n` +
        Object.entries(vars)
          .map(([k, v]) => `     variable ${k} = ${v}\n`)
          .join("") +
        `     optional secrets: NIGHTSHIFT_SLACK_WEBHOOK, VERCEL_TOKEN, NIGHTSHIFT_PR_TOKEN\n` +
        `   and Settings > Actions > General > "Allow GitHub Actions to create and approve pull requests".\n` +
        `   (Or install and log in to the gh CLI and run init again: it does all of this.)`,
    );
  } else {
    io.log(`GitHub repo: ${repo}`);
    const setSecret = async (name: string, value: string) => {
      const r = await io.run("gh", ["secret", "set", name, "--repo", repo!], { cwd: root, input: value });
      (r.code === 0 ? done : todo).push(
        r.code === 0 ? `set secret ${name}` : `could not set secret ${name}: ${r.out.trim().slice(0, 200)}`,
      );
    };
    const setVar = async (name: string, value: string) => {
      const r = await io.run("gh", ["variable", "set", name, "--repo", repo!, "--body", value], { cwd: root });
      (r.code === 0 ? done : todo).push(
        r.code === 0
          ? `set variable ${name}=${value}`
          : `could not set variable ${name}: ${r.out.trim().slice(0, 200)}`,
      );
    };

    const existing = (await io.run("gh", ["secret", "list", "--repo", repo!], { cwd: root })).out;
    const haveKey = Object.values(MODEL_DEFAULTS).some((m) => new RegExp(`^${m.secret}\\b`, "m").test(existing));
    if (haveKey) done.push("a model key secret is already set");
    else {
      const envKey =
        process.env.ANTHROPIC_API_KEY ||
        process.env.OPENAI_API_KEY ||
        process.env.AI_GATEWAY_API_KEY ||
        process.env.CLAUDE_CODE_OAUTH_TOKEN;
      io.log("Model: paste an API key (Anthropic, OpenAI or Vercel AI Gateway), or use your Claude plan:");
      io.log("  run `claude setup-token` in another terminal and paste the token it prints.");
      const key = (
        await ask("Key or token. Hidden, goes straight to a GitHub secret in your repo. Enter to skip:", {
          secret: true,
          def: o.yes ? (envKey ?? "") : "",
        })
      ).trim();
      if (key && !looksLikeKey(key)) {
        todo.push(
          "That did not look like an API key (too short or has spaces), so nothing was saved. Add ANTHROPIC_API_KEY, OPENAI_API_KEY, AI_GATEWAY_API_KEY or CLAUDE_CODE_OAUTH_TOKEN by hand.",
        );
      } else if (key) {
        const prov = providerForKey(key);
        await setSecret(MODEL_DEFAULTS[prov].secret, key);
        const answer = (
          await ask(`Model [${MODEL_DEFAULTS[prov].model}]:`, { def: MODEL_DEFAULTS[prov].model })
        ).trim();
        // never let a pasted key land in a (public) variable
        const model = answer && MODEL_ID.test(answer) && !looksLikeSecret(answer) ? answer : MODEL_DEFAULTS[prov].model;
        if (answer && model !== answer)
          io.log(
            `  "${answer.length > 12 ? `${answer.slice(0, 6)}…` : answer}" is not a model id like ${MODEL_DEFAULTS[prov].model}; using the default.`,
          );
        vars.NIGHTSHIFT_MODEL = model;
      } else
        todo.push(
          "Add a model key secret: ANTHROPIC_API_KEY, OPENAI_API_KEY or AI_GATEWAY_API_KEY, or CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token` (and the NIGHTSHIFT_MODEL variable to match).",
        );
    }
    for (const [k, v] of Object.entries(vars)) await setVar(k, v);

    if (!/^NIGHTSHIFT_SLACK_WEBHOOK\b/m.test(existing)) {
      const hook = (await ask("Slack incoming webhook URL (optional, Enter to skip):", { secret: true })).trim();
      if (hook.startsWith("https://hooks.slack.com/")) await setSecret("NIGHTSHIFT_SLACK_WEBHOOK", hook);
      else if (hook)
        todo.push(
          "That did not look like a Slack webhook (https://hooks.slack.com/...); set NIGHTSHIFT_SLACK_WEBHOOK by hand.",
        );
    }
    if (vercelProject && !/^VERCEL_TOKEN\b/m.test(existing)) {
      const vt = (
        await ask(
          "Vercel token for env var changes and runtime logs (optional; https://vercel.com/account/tokens). Hidden, Enter to skip:",
          { secret: true },
        )
      ).trim();
      if (vt && looksLikeKey(vt)) await setSecret("VERCEL_TOKEN", vt);
      else if (vt) todo.push("That did not look like a Vercel token; add VERCEL_TOKEN as a GitHub secret by hand.");
    }

    const perm = await io.run(
      "gh",
      [
        "api",
        "-X",
        "PUT",
        `repos/${repo}/actions/permissions/workflow`,
        "-f",
        "default_workflow_permissions=read",
        "-F",
        "can_approve_pull_request_reviews=true",
      ],
      { cwd: root },
    );
    if (perm.code === 0) done.push("allowed GitHub Actions to open pull requests");
    else
      todo.push(
        'Settings > Actions > General: enable "Allow GitHub Actions to create and approve pull requests" (or add a NIGHTSHIFT_PR_TOKEN secret).',
      );
  }

  // 6. the dispatch token, so the app can wake the workflow
  const owner = repo?.split("/")[0];
  const patUrl =
    "https://github.com/settings/personal-access-tokens/new?" +
    new URLSearchParams({
      name: `nightshift ${repo?.split("/")[1] ?? ""}`.trim().slice(0, 40),
      description:
        "Lets the app send repository_dispatch events to wake the nightshift workflow. Pick only this repository.",
      ...(owner ? { target_name: owner } : {}),
      expires_in: "366",
      contents: "write",
    }).toString();
  const vercelLinked = !!vercelProject && (await io.run("vercel", ["--version"], { cwd: appDir })).code === 0;
  const tokenHow = `Create a fine-grained token for ${repo ?? "this repo"} only, with Contents: read and write (it is only used to send repository_dispatch):\n     ${patUrl}`;
  const token = vercelLinked
    ? (
        await ask(`${tokenHow}\n   Paste it here to add it to Vercel's production env (hidden, Enter to skip):`, {
          secret: true,
        })
      ).trim()
    : "";
  if (token && !/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token)) {
    todo.push(
      `That did not look like a GitHub token (github_pat_...), so nothing was saved.\n   ${tokenHow}\n   Then set it as NIGHTSHIFT_GITHUB_TOKEN in your production env.`,
    );
  } else if (token) {
    const r = await io.run("vercel", ["env", "add", "NIGHTSHIFT_GITHUB_TOKEN", "production"], {
      cwd: appDir,
      input: token,
    });
    if (r.code === 0) done.push("added NIGHTSHIFT_GITHUB_TOKEN to Vercel (production)");
    else
      todo.push(
        `vercel env add failed: ${r.out.trim().slice(0, 200)}. Add NIGHTSHIFT_GITHUB_TOKEN in the Vercel project settings.`,
      );
  } else {
    todo.push(
      `${tokenHow}\n   Then set it as NIGHTSHIFT_GITHUB_TOKEN in your production env (Vercel: Settings > Environment Variables${vercelLinked ? ", or `vercel env add NIGHTSHIFT_GITHUB_TOKEN production`" : ""}).${vercelProject ? "" : `\n   Not on Vercel? Also set NIGHTSHIFT_REPO=${repo ?? "owner/repo"}.`}`,
    );
  }

  todo.push("Commit and push, then redeploy so the hook and the token are live.");
  return { app: appRel, repo, done, todo };
}

/** pnpm 10+ blocks dependency install scripts until approved, and writes a placeholder that makes every later command fail. */
export function allowEsbuild(root: string): boolean {
  const f = join(root, "pnpm-workspace.yaml");
  if (!existsSync(f)) return false;
  const y = readFileSync(f, "utf8");
  const placeholder = /^([ \t]+esbuild:)[ \t]*set this to true or false[ \t]*$/m;
  if (placeholder.test(y)) {
    writeFileSync(f, y.replace(placeholder, "$1 true"));
    return true;
  }
  return false;
}

async function detectRepo(io: InitIO, cwd: string): Promise<string | undefined> {
  const r = await io.run("git", ["remote", "get-url", "origin"], { cwd });
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(r.out.trim());
  return m ? `${m[1]}/${m[2]}` : undefined;
}

function readVercelProject(dir: string): { projectId: string; orgId?: string } | undefined {
  const f = join(dir, ".vercel", "project.json");
  if (!existsSync(f)) return undefined;
  try {
    const j = JSON.parse(readFileSync(f, "utf8"));
    return typeof j.projectId === "string"
      ? { projectId: j.projectId, orgId: typeof j.orgId === "string" ? j.orgId : undefined }
      : undefined;
  } catch {
    return undefined;
  }
}

/** The real terminal: readline prompts (hidden for secrets) and spawn without a shell. */
export function terminalIO(): InitIO {
  return {
    log: (m) => console.log(m),
    ask: (question, opts = {}) =>
      new Promise((resolve) => {
        if (!process.stdin.isTTY) return resolve(opts.def ?? "");
        const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
        let muted = false;
        if (opts.secret) {
          const orig = out._writeToOutput.bind(rl);
          out._writeToOutput = (s: string) => (muted ? (s.includes("\n") ? orig("\n") : orig("*")) : orig(s));
        }
        rl.question(`\n? ${question} `, (a) => {
          rl.close();
          resolve(a);
        });
        muted = !!opts.secret;
      }),
    run: (cmd, args, opts = {}) =>
      new Promise((resolve) => {
        let out = "";
        let child: ChildProcessWithoutNullStreams;
        try {
          child = spawn(cmd, args, { cwd: opts.cwd, stdio: ["pipe", "pipe", "pipe"] });
        } catch (e) {
          return resolve({ code: 127, out: String(e) });
        }
        child.on("error", (e) => resolve({ code: 127, out: String(e) }));
        child.stdout.on("data", (d) => (out += d));
        child.stderr.on("data", (d) => (out += d));
        child.on("close", (code) => resolve({ code: code ?? 1, out }));
        if (opts.input !== undefined) child.stdin.end(opts.input);
        else child.stdin.end();
      }),
  };
}
