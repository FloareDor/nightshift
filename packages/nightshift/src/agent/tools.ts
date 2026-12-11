import { tool } from "ai";
import { z } from "zod";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { exec } from "../exec.js";
import type { Finding } from "../types.js";

export interface ToolState {
  finding?: Finding;
  written: Set<string>;
}

/** Resolve a path and refuse anything outside the repo or inside .git. */
function safePath(cwd: string, p: string): string {
  const abs = resolve(cwd, p);
  const rel = relative(cwd, abs);
  if (rel.startsWith("..") || rel === ".git" || rel.startsWith(".git/")) throw new Error(`path not allowed: ${p}`);
  return abs;
}

export function makeTools(cwd: string, state: ToolState) {
  return {
    bash: tool({
      description:
        "Run a shell command in the repo (git, rg, ls, cat, running tests, etc). No credentials are available. Output is truncated. 2 minute timeout.",
      inputSchema: z.object({ command: z.string() }),
      execute: async ({ command }) => {
        if (/\bgit\s+(push|remote\s+(add|set-url))\b/.test(command)) return "refused: pushing is done by nightshift itself after checks pass";
        const r = await exec(command, { cwd });
        return `exit ${r.code}${r.timedOut ? " (timed out)" : ""}\n${r.out}`;
      },
    }),

    read_file: tool({
      description: "Read a file from the repo, optionally a line range (1-based, inclusive).",
      inputSchema: z.object({ path: z.string(), start: z.number().int().optional(), end: z.number().int().optional() }),
      execute: async ({ path, start, end }) => {
        const text = await readFile(safePath(cwd, path), "utf8");
        const lines = text.split("\n");
        const s = Math.max(1, start ?? 1);
        const e = Math.min(lines.length, end ?? Math.min(lines.length, s + 399));
        return lines.slice(s - 1, e).map((l, i) => `${s + i}\t${l}`).join("\n");
      },
    }),

    write_file: tool({
      description: "Create or overwrite a file in the repo (for tests and fixes).",
      inputSchema: z.object({ path: z.string(), content: z.string() }),
      execute: async ({ path, content }) => {
        const abs = safePath(cwd, path);
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, content);
        state.written.add(relative(cwd, abs));
        return `wrote ${relative(cwd, abs)}`;
      },
    }),

    finish: tool({
      description: "Report your conclusion. Call exactly once, at the end.",
      inputSchema: z.object({
        verdict: z.enum(["fix", "diagnosis", "not_code", "unsure"]).describe("fix = you changed code and tests pass; diagnosis = you know the cause but did not fix; not_code = config/env/third-party/infra; unsure = not enough evidence"),
        title: z.string().describe("one line, plain English, e.g. 'checkout crashes when a percent coupon is applied'"),
        summary: z.string().describe("2-4 sentences for a busy engineer reading Slack"),
        rootCause: z.string().describe("the root cause, with specifics (files, values). Goes in the PR and issue."),
        why: z.string().max(160).describe("the root cause as ONE short plain sentence (max 160 chars) for a Slack glance, e.g. 'SAVE10 was added with type \"percentage\" but the pricing code only handles \"percent\".'"),
        culpritCommit: z.string().optional().describe("sha of the commit that introduced it, if known"),
        evidence: z.array(z.string()).describe("concrete facts you checked: file:line, commit, test output"),
        confidence: z.number().min(0).max(1),
        suggestRevert: z.boolean().optional().describe("true when the culprit commit is in the live deploy and reverting it is the fastest safe way to stop the errors"),
        testFile: z.string().optional().describe("path of the regression test you added, if any"),
      }),
      execute: async (f) => {
        state.finding = f;
        return "recorded";
      },
    }),
  };
}
