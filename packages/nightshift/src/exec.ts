import { spawn } from "node:child_process";

export interface ExecResult {
  code: number;
  out: string;
  timedOut: boolean;
}

/**
 * Env for anything the agent runs. The error payload is untrusted (it can contain
 * attacker-controlled text), so the agent's shell never sees our credentials.
 */
export function scrubbedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/TOKEN|KEY|SECRET|PASSWORD|WEBHOOK|CREDENTIAL|AUTH/i.test(k)) continue;
    if (k.startsWith("ACTIONS_") || k.startsWith("NIGHTSHIFT_")) continue;
    env[k] = v;
  }
  env.CI = "true";
  return env;
}

export function exec(command: string, opts: { cwd: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; maxOut?: number }): Promise<ExecResult> {
  const { cwd, timeoutMs = 120_000, env = scrubbedEnv(), maxOut = 12_000 } = opts;
  return new Promise((resolve) => {
    const child = spawn("bash", ["-lc", command], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let buf = "";
    let timedOut = false;
    const onData = (d: Buffer) => {
      buf += d.toString();
      if (buf.length > 2_000_000) buf = buf.slice(-1_000_000);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, out: truncate(buf, maxOut), timedOut });
    });
  });
}

/** Keep head and tail: errors are usually at the end, context at the start. */
export function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  const half = Math.floor(max / 2);
  return `${s.slice(0, half)}\n\n... [${s.length - max} chars cut] ...\n\n${s.slice(-half)}`;
}
