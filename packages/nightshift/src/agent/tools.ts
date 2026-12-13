import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { type ToolSet, tool } from "ai";
import { z } from "zod";
import { exec } from "../exec.js";
import type { Finding } from "../types.js";
import type { LogLine } from "../vercel.js";

export interface ToolState {
  finding?: Finding;
  written: Set<string>;
  /** error time (ISO), for the logs tool's window */
  errorAt?: string;
}

export function searchLogs(
  logs: LogLine[],
  errorAt: string | undefined,
  f: { contains?: string; level?: string; path?: string; minutes?: number },
): string {
  const at = errorAt ? Date.parse(errorAt) : NaN;
  const win = (f.minutes ?? 20) * 60_000;
  const needle = f.contains?.toLowerCase();
  const hits = logs.filter((l) => {
    if (needle && !l.message.toLowerCase().includes(needle)) return false;
    if (f.level && f.level !== "any" && l.level !== f.level) return false;
    if (f.path && !(l.path ?? "").startsWith(f.path)) return false;
    const t = Date.parse(l.t);
    if (!Number.isNaN(at) && !Number.isNaN(t) && Math.abs(t - at) > win) return false;
    return true;
  });
  if (!hits.length) return `no matching lines (${logs.length} lines available)`;
  const shown = hits.slice(-60);
  return (
    `${hits.length} matching lines${hits.length > shown.length ? `, showing the last ${shown.length}` : ""}:\n` +
    shown
      .map(
        (l) =>
          `${l.t} ${l.level ?? "-"} ${l.status ?? ""} ${l.path ?? ""} ${l.message.replace(/\s+/g, " ").slice(0, 300)}`,
      )
      .join("\n")
  );
}

/** What the agent reports at the end: the "finish" tool input, or the claude-code engine's structured output. */
export const FINDING = z.object({
  verdict: z
    .enum(["fix", "diagnosis", "not_code", "unsure"])
    .describe(
      "fix = you changed code and tests pass; diagnosis = you know the cause but did not fix; not_code = config/env/third-party/infra; unsure = not enough evidence",
    ),
  title: z.string().describe("one line, plain English, e.g. 'checkout crashes when a percent coupon is applied'"),
  summary: z.string().describe("2-4 sentences for a busy engineer reading Slack"),
  rootCause: z.string().describe("the root cause, with specifics (files, values). Goes in the PR and issue."),
  why: z
    .string()
    .max(160)
    .describe(
      "the root cause as ONE short plain sentence (max 160 chars) for a Slack glance: what broke and why, in plain words, without repeating the error message, e.g. 'The cache key dropped the locale, so French users got the English page.'",
    ),
  culpritCommit: z.string().optional().describe("sha of the commit that introduced it, if known"),
  evidence: z.array(z.string()).describe("concrete facts you checked: file:line, commit, test output"),
  confidence: z.number().min(0).max(1),
  suggestRevert: z
    .boolean()
    .optional()
    .describe(
      "true when the culprit commit is in the live deploy and reverting it is the fastest safe way to stop the errors",
    ),
  testFile: z.string().optional().describe("path of the regression test you added, if any"),
});

/** Resolve a path and refuse anything outside the repo or inside .git. */
function safePath(cwd: string, p: string): string {
  const abs = resolve(cwd, p);
  const rel = relative(cwd, abs);
  if (rel.startsWith("..") || rel === ".git" || rel.startsWith(".git/")) throw new Error(`path not allowed: ${p}`);
  return abs;
}

export function makeTools(cwd: string, state: ToolState, logs?: LogLine[]): ToolSet {
  const logTool: ToolSet = logs?.length
    ? {
        logs: tool({
          description:
            "Search the production runtime logs (Vercel) from around the error time. Filter by text, level, request path, and minutes around the error. Returns up to 60 lines, oldest first. Messages are redacted.",
          inputSchema: z.object({
            contains: z.string().optional().describe("case-insensitive text to look for"),
            level: z.enum(["error", "warning", "info", "any"]).optional(),
            path: z.string().optional().describe("request path prefix, e.g. /checkout"),
            minutes: z.number().optional().describe("only lines within this many minutes of the error (default 20)"),
          }),
          execute: async ({ contains, level, path, minutes }) =>
            searchLogs(logs, state.errorAt, { contains, level, path, minutes }),
        }),
      }
    : ({} as ToolSet);
  return {
    ...logTool,
    bash: tool({
      description:
        "Run a shell command in the repo (git, git grep, ls, cat, running tests, etc). No credentials are available. Output is truncated. 2 minute timeout.",
      inputSchema: z.object({ command: z.string() }),
      execute: async ({ command }) => {
        if (/\bgit\s+(push|remote\s+(add|set-url))\b/.test(command))
          return "refused: pushing is done by nightshift itself after checks pass";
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
        return lines
          .slice(s - 1, e)
          .map((l, i) => `${s + i}\t${l}`)
          .join("\n");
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
      inputSchema: FINDING,
      execute: async (f) => {
        state.finding = f;
        return "recorded";
      },
    }),
  };
}
