import { execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  allowEsbuild,
  type InitIO,
  init,
  looksLikeSecret,
  nextMajor,
  pickApp,
  providerForKey,
  vitestConfig,
  writeInstrumentation,
} from "../src/init.js";

function nextApp(opts: { src?: boolean; test?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ns-init-"));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name: "web",
        scripts: { build: "next build", ...(opts.test ? { test: "vitest run" } : {}) },
        dependencies: { next: "16.1.0" },
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { paths: { "@/*": [opts.src ? "./src/*" : "./*"] } } }),
  );
  mkdirSync(join(dir, opts.src ? "src/app" : "app"), { recursive: true });
  writeFileSync(join(dir, "package-lock.json"), "{}");
  execSync("git init -q -b main && git remote add origin https://github.com/acme/web.git", { cwd: dir });
  return dir;
}

/** Scripted terminal: answers in order, records every command (and stdin length, never the value). */
function fakeIO(answers: string[], ghWorks = true) {
  const calls: string[] = [];
  const logs: string[] = [];
  const io: InitIO = {
    log: (m) => logs.push(m),
    ask: async () => answers.shift() ?? "",
    run: async (cmd, args, opts) => {
      calls.push(`${cmd} ${args.join(" ")}${opts?.input !== undefined ? ` <stdin:${opts.input.length}>` : ""}`);
      if (cmd === "git")
        return { code: 0, out: execSync(`git ${args.map((a) => `'${a}'`).join(" ")}`, { cwd: opts?.cwd }).toString() };
      if (cmd === "gh") return { code: ghWorks ? 0 : 1, out: "" };
      if (cmd === "vercel") return { code: 127, out: "not found" };
      return { code: 0, out: "" }; // package installs
    },
  };
  return { io, calls, logs };
}

describe("init", () => {
  it("sets up a fresh create-next-app style app end to end", async () => {
    const dir = nextApp();
    const { io, calls } = fakeIO(["y", "sk-ant-0123456789abcdefghijklmnop", "", ""]);
    const r = await init({ cwd: dir, io, template: "name: nightshift\n" });
    expect(r.repo).toBe("acme/web");
    expect(readFileSync(join(dir, "instrumentation.ts"), "utf8")).toContain(
      "export const onRequestError = nightshift();",
    );
    expect(readFileSync(join(dir, ".github/workflows/nightshift.yml"), "utf8")).toBe("name: nightshift\n");
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).scripts.test).toBe(
      "vitest run --passWithNoTests",
    );
    expect(existsSync(join(dir, "vitest.config.mts"))).toBe(true);
    expect(calls).toContain("npm install nightshift-oncall@0");
    expect(calls).toContain("npm install -D vitest@3");
    expect(calls).toContain("gh secret set ANTHROPIC_API_KEY --repo acme/web <stdin:33>");
    expect(calls).toContain("gh variable set NIGHTSHIFT_MODEL --repo acme/web --body anthropic:claude-sonnet-5-5");
    expect(calls.join("\n")).not.toContain("sk-ant-0123");
    expect(
      r.todo.some(
        (t) =>
          t.includes("personal-access-tokens/new?") && t.includes("contents=write") && t.includes("target_name=acme"),
      ),
    ).toBe(true);
  });

  it("never puts a key into a variable, and rejects things that are not keys", async () => {
    const dir = nextApp({ test: true });
    const { io, calls } = fakeIO([
      "sk-ant-0123456789abcdefghijklmnop",
      "sk-ant-pasted-into-the-model-prompt-0123456789",
    ]);
    await init({ cwd: dir, io, template: "x", skipInstall: true });
    expect(calls).toContain("gh variable set NIGHTSHIFT_MODEL --repo acme/web --body anthropic:claude-sonnet-5-5");
    expect(calls.join("\n")).not.toContain("pasted");

    const dir2 = nextApp({ test: true });
    const two = fakeIO(["y"]);
    const r2 = await init({ cwd: dir2, io: two.io, template: "x", skipInstall: true });
    expect(two.calls.some((c) => c.startsWith("gh secret set"))).toBe(false);
    expect(r2.todo.join("\n")).toContain("did not look like an API key");
  });

  it("a token from `claude setup-token` sets up the claude-code engine", async () => {
    const dir = nextApp({ test: true });
    const token = "sk-ant-oat01-" + "0123456789abcdefghij";
    const { io, calls } = fakeIO([token, ""]);
    await init({ cwd: dir, io, template: "x", skipInstall: true });
    expect(calls).toContain(`gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo acme/web <stdin:${token.length}>`);
    expect(calls).toContain("gh variable set NIGHTSHIFT_MODEL --repo acme/web --body claude-code");
    expect(calls.join("\n")).not.toContain("sk-ant-oat01");
  });

  it("without gh, prints the GitHub steps instead", async () => {
    const dir = nextApp({ src: true, test: true });
    const { io } = fakeIO([], false);
    const r = await init({ cwd: dir, io, template: "x", skipInstall: true });
    expect(existsSync(join(dir, "src/instrumentation.ts"))).toBe(true);
    expect(r.todo.join("\n")).toContain("Allow GitHub Actions to create and approve pull requests");
    expect(r.todo.join("\n")).toContain("NIGHTSHIFT_REPO=acme/web");
  });

  it("monorepo: picks the production app and points the test command at it", async () => {
    const root = mkdtempSync(join(tmpdir(), "ns-mono-"));
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "mono", private: true }));
    writeFileSync(join(root, "pnpm-lock.yaml"), "");
    for (const a of ["docs", "web"]) {
      mkdirSync(join(root, "apps", a, "app"), { recursive: true });
      writeFileSync(
        join(root, "apps", a, "package.json"),
        JSON.stringify({ name: a, scripts: { test: "vitest run" }, dependencies: { next: "16.0.0" } }),
      );
    }
    execSync("git init -q -b main && git remote add origin git@github.com:acme/mono.git", { cwd: root });
    expect(pickApp(root, ["apps/docs", "apps/web"])).toBe("apps/web");
    const { io, calls } = fakeIO(["", "sk-proj-0123456789abcdefghijkl", ""]);
    const r = await init({ cwd: root, io, template: "x" });
    expect(r.app).toBe("apps/web");
    expect(calls).toContain("pnpm add nightshift-oncall@0");
    expect(calls).toContain("gh variable set NIGHTSHIFT_TEST_CMD --repo acme/mono --body cd apps/web && pnpm test");
    expect(calls).toContain("gh secret set OPENAI_API_KEY --repo acme/mono <stdin:30>");
  });
});

describe("init helpers", () => {
  it("adds to an existing instrumentation file, or asks for a manual merge", () => {
    const dir = mkdtempSync(join(tmpdir(), "ns-instr-"));
    writeFileSync(join(dir, "instrumentation.ts"), "export function register() {}\n");
    expect(writeInstrumentation(dir, true).action).toBe("appended");
    const src = readFileSync(join(dir, "instrumentation.ts"), "utf8");
    expect(src.startsWith('import { nightshift } from "nightshift-oncall/next";\nexport function register() {}')).toBe(
      true,
    );
    expect(writeInstrumentation(dir, true).action).toBe("present");
    writeFileSync(join(dir, "instrumentation.ts"), "export async function onRequestError() {}\n");
    expect(writeInstrumentation(dir, true).action).toBe("manual");
  });

  it("maps the @/ alias for Vitest", () => {
    const dir = mkdtempSync(join(tmpdir(), "ns-vc-"));
    writeFileSync(join(dir, "tsconfig.json"), '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }');
    expect(vitestConfig(dir)).toContain('new URL("./src", import.meta.url)');
  });

  it("small pieces", () => {
    expect(providerForKey("sk-ant-x")).toBe("anthropic");
    expect(providerForKey("sk-proj-x")).toBe("openai");
    expect(providerForKey("vck_x")).toBe("gateway");
    expect(nextMajor("^15.2.0")).toBe(15);
    expect(nextMajor("latest")).toBe(99);
    expect(looksLikeSecret("anthropic:claude-sonnet-5-5")).toBe(false);
    expect(looksLikeSecret("sk-ant-abc")).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "ns-pnpm-"));
    writeFileSync(
      join(dir, "pnpm-workspace.yaml"),
      "packages:\n  - apps/*\nallowBuilds:\n  esbuild: set this to true or false\n",
    );
    expect(allowEsbuild(dir)).toBe(true);
    expect(readFileSync(join(dir, "pnpm-workspace.yaml"), "utf8")).toContain("  esbuild: true\n");
  });
});
