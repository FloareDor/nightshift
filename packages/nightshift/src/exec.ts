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
    // GIT_CONFIG_COUNT/KEY_n/VALUE_n go together (dropping only KEY_n breaks every git command)
    // and can carry credentials, e.g. http.extraheader
    if (k.startsWith("GIT_CONFIG_") || k === "GIT_ASKPASS" || k === "SSH_AUTH_SOCK") continue;
    env[k] = v;
  }
  env.CI = "true";
  env.NO_COLOR = "1";
  env.FORCE_COLOR = "0";
  return env;
}

export function exec(
  command: string,
  opts: { cwd: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; maxOut?: number },
): Promise<ExecResult> {
  const { cwd, timeoutMs = 120_000, env = scrubbedEnv(), maxOut = 12_000 } = opts;
  return new Promise((resolve) => {
    // own process group, so a timeout also kills anything the command backgrounded
    const child = spawn("bash", ["-lc", command], { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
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
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, timeoutMs);
    child.on("exit", () => {
      try {
        process.kill(-child.pid!, "SIGKILL"); // leftovers it started in the background (they would hold the pipes open)
      } catch {
        // group already gone
      }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, out: truncate(stripAnsi(buf), maxOut), timedOut });
    });
  });
}

export function stripAnsi(s: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matches terminal escape codes on purpose
  return s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
}

/** Keep head and tail: errors are usually at the end, context at the start. */
export function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  const half = Math.floor(max / 2);
  return `${s.slice(0, half)}\n\n... [${s.length - max} chars cut] ...\n\n${s.slice(-half)}`;
}
