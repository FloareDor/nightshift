// biome-ignore-all lint/suspicious/noExplicitAny: the Claude Code stream is untyped JSON; every field is checked where it is read
/**
 * The claude-code engine: the investigation runs in the official Claude Code CLI (`claude -p`)
 * instead of nightshift's own agent loop, so it can use the repo owner's Claude plan
 * (CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`) or an Anthropic API key.
 *
 * Only the agent changes. Context, prompt and the fix gate are the same as the default engine:
 * whatever Claude Code writes still has to pass checkFix before it can become a PR.
 *
 * nightshift never sees a login flow and never sends the token anywhere: it hands the
 * repo owner's own token, from their own secret, to the unmodified CLI on their own runner.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { z } from "zod";
import { scrubbedEnv } from "../exec.js";
import type { Finding } from "../types.js";
import type { LogLine } from "../vercel.js";
import type { TraceEntry } from "./investigate.js";
import { FINDING } from "./tools.js";

export interface ClaudeCodeEngine {
  engine: "claude-code";
  /** Passed to `claude --model` (an alias like "sonnet" or a full model name). Default: the CLI's own default. */
  model?: string;
}

export function isClaudeCode(m: unknown): m is ClaudeCodeEngine {
  return typeof m === "object" && m !== null && (m as { engine?: unknown }).engine === "claude-code";
}

/** Built-in Claude Code tools the investigation may use. No web, no subagents, no MCP. */
export const CC_TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep"];
/** The checkout has no push credentials anyway; this blocks push attempts too. */
export const CC_DENY = ["Bash(git push *)", "Bash(git remote *)", "Bash(curl *)", "Bash(wget *)"];

export function claudeArgs(o: { system: string; schema: string; model?: string; addDir?: string }): string[] {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--append-system-prompt",
    o.system,
    "--json-schema",
    o.schema,
    "--tools",
    CC_TOOLS.join(","),
    "--allowedTools",
    ...CC_TOOLS,
    "--disallowedTools",
    ...CC_DENY,
    // anything that would ask for permission is refused: nobody is there to answer
    "--permission-prompts",
    "none",
    "--strict-mcp-config",
    "--no-session-persistence",
  ];
  if (o.model) args.push("--model", o.model);
  if (o.addDir) args.push("--add-dir", o.addDir);
  return args;
}

/**
 * Env for the CLI: the same scrubbed env the default engine gives its shell, plus the one
 * credential the CLI needs. CLAUDE_CODE_SUBPROCESS_ENV_SCRUB keeps that credential out of
 * the commands Claude Code runs.
 */
export function claudeEnv(src: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = scrubbedEnv();
  if (src.CLAUDE_CODE_OAUTH_TOKEN) env.CLAUDE_CODE_OAUTH_TOKEN = src.CLAUDE_CODE_OAUTH_TOKEN;
  else if (src.ANTHROPIC_API_KEY) env.ANTHROPIC_API_KEY = src.ANTHROPIC_API_KEY;
  env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = "1";
  env.DISABLE_AUTOUPDATER = "1";
  return env;
}

export interface StreamSummary {
  finding?: Finding;
  trace: TraceEntry[];
  steps: number;
  usage: { input: number; output: number; cachedInput: number };
  tokens: number;
  model?: string;
  error?: string;
}

/** Folds the CLI's stream-json lines into a trace, usage and the final finding. */
export class StreamReader {
  private trace: TraceEntry[] = [];
  private byId = new Map<string, TraceEntry>();
  private messages = new Set<string>();
  private result?: any;
  private model?: string;
  private errors: string[] = [];

  constructor(private log: (m: string) => void = () => {}) {}

  line(raw: string) {
    let ev: any;
    try {
      ev = JSON.parse(raw);
    } catch {
      return;
    }
    if (ev.type === "system" && ev.subtype === "init") this.model = ev.model;
    if (ev.type === "assistant" && !ev.parent_tool_use_id) {
      const id = ev.message?.id ?? String(this.messages.size);
      this.messages.add(id);
      const step = this.messages.size;
      for (const b of ev.message?.content ?? []) {
        if (b.type === "text" && b.text?.trim()) this.trace.push({ step, text: b.text.trim().slice(0, 2000) });
        if (b.type === "tool_use" && b.name !== "StructuredOutput") {
          const e: TraceEntry = { step, tool: b.name, input: b.input };
          this.trace.push(e);
          this.byId.set(b.id, e);
          this.log(`  [${step}] ${b.name} ${JSON.stringify(b.input).slice(0, 160)}`);
        }
      }
    }
    if (ev.type === "user") {
      for (const b of ev.message?.content ?? []) {
        if (b.type !== "tool_result") continue;
        const e = this.byId.get(b.tool_use_id);
        if (!e) continue;
        const c =
          typeof b.content === "string"
            ? b.content
            : Array.isArray(b.content)
              ? b.content.map((x: any) => x.text ?? "").join("\n")
              : "";
        e.output = c.slice(0, 3000);
      }
    }
    if (ev.type === "result") {
      this.result = ev;
      if (ev.is_error) this.errors.push(String(ev.result ?? ev.subtype ?? "error").slice(0, 500));
    }
  }

  summary(): StreamSummary {
    const u = this.result?.usage ?? {};
    const cached = u.cache_read_input_tokens ?? 0;
    const input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + cached;
    const output = u.output_tokens ?? 0;
    const parsed = FINDING.safeParse(this.result?.structured_output);
    if (this.result && !this.result.is_error && !parsed.success)
      this.errors.push(`no valid conclusion: ${z.prettifyError(parsed.error).slice(0, 300)}`);
    return {
      finding: parsed.success ? parsed.data : undefined,
      trace: this.trace,
      steps: this.result?.num_turns ?? this.messages.size,
      usage: { input, output, cachedInput: cached },
      tokens: input + output,
      model: this.model ? `claude-code/${this.model}` : "claude-code",
      error: this.errors.join("; ") || (this.result ? undefined : "Claude Code exited without a result"),
    };
  }
}

/** `claude` from PATH, else the npm package. */
export function claudeCommand(env: NodeJS.ProcessEnv): [string, string[]] {
  const onPath = (env.PATH ?? "").split(delimiter).some((d) => d && existsSync(join(d, "claude")));
  return onPath ? ["claude", []] : ["npx", ["--yes", "@anthropic-ai/claude-code@2"]];
}

export interface RunClaudeCodeOptions {
  cwd: string;
  system: string;
  /** Gets the path of the runtime logs file, when there are logs. */
  prompt: (logsFile?: string) => string;
  engine: ClaudeCodeEngine;
  logs?: LogLine[];
  /** Kill the CLI after this long. Default 20 minutes (the job allows 30). */
  timeoutMs?: number;
  log?: (m: string) => void;
  /** Tests: replace the process. */
  spawnImpl?: typeof spawn;
}

/** The conclusion's JSON Schema for --json-schema. The CLI rejects a "$schema" key. */
export function findingSchema(): string {
  const { $schema: _, ...schema } = z.toJSONSchema(FINDING) as Record<string, unknown>;
  return JSON.stringify(schema);
}

export function formatLogLines(logs: LogLine[]): string {
  return `${logs
    .map(
      (l) =>
        `${l.t} ${l.level ?? "-"} ${l.status ?? ""} ${l.path ?? ""} ${l.message.replace(/\s+/g, " ").slice(0, 300)}`,
    )
    .join("\n")}\n`;
}

export async function runClaudeCode(o: RunClaudeCodeOptions): Promise<StreamSummary> {
  const log = o.log ?? ((m) => console.log(m));
  const env = claudeEnv();
  // no token or key: fine on a laptop where the CLI is already logged in; in CI it fails below with a hint
  const hasCredential = !!(env.CLAUDE_CODE_OAUTH_TOKEN || env.ANTHROPIC_API_KEY);
  let addDir: string | undefined;
  let logsFile: string | undefined;
  if (o.logs?.length) {
    addDir = mkdtempSync(join(tmpdir(), "nightshift-logs-"));
    logsFile = join(addDir, "runtime-logs.txt");
    writeFileSync(logsFile, formatLogLines(o.logs));
  }
  const schema = findingSchema();
  const args = claudeArgs({ system: o.system, schema, model: o.engine.model, addDir });
  const [cmd, pre] = claudeCommand(env);
  const reader = new StreamReader(log);
  const child = (o.spawnImpl ?? spawn)(cmd, [...pre, ...args], { cwd: o.cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  let stderr = "";
  child.stdout!.on("data", (d: Buffer) => {
    buf += d.toString();
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      reader.line(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
  });
  child.stderr!.on("data", (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-4000);
  });
  child.stdin!.end(o.prompt(logsFile));
  let timedOut = false;
  const timer = setTimeout(
    () => {
      timedOut = true;
      child.kill("SIGKILL");
    },
    o.timeoutMs ?? 20 * 60_000,
  );
  const code: number = await new Promise((resolve) => {
    child.on("error", (e) => {
      stderr += String(e);
      resolve(1);
    });
    child.on("close", (c) => resolve(c ?? 1));
  });
  clearTimeout(timer);
  if (buf.trim()) reader.line(buf);
  const s = reader.summary();
  if (timedOut) s.error = `Claude Code timed out${s.error ? `; ${s.error}` : ""}`;
  else if (code !== 0 && !s.finding)
    s.error = `${s.error ?? "Claude Code failed"} (exit ${code})${stderr.trim() ? `: ${stderr.trim().slice(-500)}` : ""}`;
  if (s.error && /bubblewrap|socat|sandbox/i.test(s.error))
    s.error += ". Install bubblewrap and socat (the nightshift workflow does this for you).";
  if (s.error && /credit balance/i.test(s.error))
    s.error +=
      ". The token is billed as API usage with no credits left. If you meant to use your Claude plan, run `claude setup-token` while logged in with your Pro or Max account (not an Anthropic Console account), or add credits to the API account.";
  if (s.error && !s.finding && !hasCredential && /auth|log ?in|api key|credential|401/i.test(s.error))
    s.error += ". Set CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`) or ANTHROPIC_API_KEY.";
  if (s.error) log(`claude-code: ${s.error}`);
  return s;
}

/** Same instructions as the default engine, minus the "finish" tool. */
export function adaptSystem(system: string): string {
  return system.replace(
    'When you are done call "finish" exactly once.',
    "When you are done, report your conclusion as the structured output.",
  );
}
