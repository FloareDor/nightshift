/**
 * Deterministic hints that an error is NOT a code bug, gathered before the agent starts.
 * The agent decides; these make sure it doesn't miss the obvious (an env var rotated 4 minutes
 * before a deploy, a Stripe 401, a database out of connections).
 */
import { exec } from "./exec.js";
import type { ErrorEvent } from "./types.js";
import type { VercelContext } from "./vercel.js";

export type SignalKind =
  "auth" | "network" | "rate_limit" | "db_limit" | "upstream" | "env_missing" | "env_changed" | "logs";

export interface Signal {
  kind: SignalKind;
  /** one line for the prompt and the Slack message */
  text: string;
  /** how strongly this alone points outside the code */
  strength: "strong" | "weak";
}

const SERVICES: Array<[RegExp, string]> = [
  [/stripe/i, "Stripe"],
  [/openai/i, "OpenAI"],
  [/anthropic/i, "Anthropic"],
  [/prisma|postgres|\bpg\b|neon|supabase|planetscale|mysql|drizzle/i, "the database"],
  [/redis|upstash|kv\b/i, "Redis"],
  [/resend|sendgrid|postmark|mailgun/i, "the email provider"],
  [/twilio/i, "Twilio"],
  [/clerk|auth0|next-?auth/i, "the auth provider"],
  [/s3|aws/i, "AWS"],
];

function service(text: string): string | undefined {
  return SERVICES.find(([re]) => re.test(text))?.[1];
}

/** Signals from the error itself (name, message, cause chain). */
export function errorSignals(e: ErrorEvent): Signal[] {
  const all = `${e.name}: ${e.message}\n${e.cause ?? ""}`;
  const svc = service(`${e.name} ${e.message} ${e.cause ?? ""}`);
  const out: Signal[] = [];
  const status = Number(
    /(?:statusCode|status)[:=]\s*(\d{3})/.exec(all)?.[1] ?? /\b(40[13]|429|5\d\d)\b/.exec(e.message)?.[1] ?? 0,
  );

  if (
    /AuthenticationError|Invalid API Key|invalid_api_key|api key (?:is )?(?:invalid|expired|revoked)|Unauthorized|PermissionError/i.test(
      all,
    ) ||
    status === 401 ||
    status === 403
  ) {
    out.push({
      kind: "auth",
      strength: "strong",
      text: `${svc ?? "An outside service"} rejected our credentials${status ? ` (HTTP ${status})` : ""}: a key that is wrong, expired or rotated is config, not code.`,
    });
  }
  if (
    /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|fetch failed|socket hang up/i.test(
      all,
    )
  ) {
    const code = /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN|UND_ERR_\w+/.exec(all)?.[0];
    out.push({
      kind: "network",
      strength: "strong",
      text: `A network call${svc ? ` to ${svc}` : ""} failed${code ? ` (${code})` : ""}: the other side is down, unreachable, or the URL/host config is wrong.`,
    });
  }
  if (status === 429 || /rate.?limit|too many requests|RateLimitError/i.test(all)) {
    out.push({
      kind: "rate_limit",
      strength: "strong",
      text: `${svc ?? "An outside service"} is rate limiting us (429).`,
    });
  }
  if (
    /too many (?:connections|clients)|remaining connection slots|connection pool timeout|Timed out fetching a new connection|\bP1001\b|\bP1017\b|\bP2024\b|\b53300\b|max_connections|Can't reach database server/i.test(
      all,
    )
  ) {
    out.push({
      kind: "db_limit",
      strength: "strong",
      text: "The database refused or ran out of connections: capacity or connection config, usually not the code that crashed.",
    });
  }
  if (status >= 500 && status < 600 && svc) {
    out.push({
      kind: "upstream",
      strength: "weak",
      text: `${svc} answered HTTP ${status}: possibly an outage on their side.`,
    });
  }
  const envName =
    /\b([A-Z][A-Z0-9]*_[A-Z0-9_]{2,})\b[^.\n]{0,60}\b(missing|not set|not defined|undefined|is required|must be set|empty)\b/i.exec(
      all,
    ) ??
    /\b(missing|no)\b[^.\n]{0,30}\b(?:env(?:ironment)? var(?:iable)?|api key)\b[^.\n]{0,20}\b([A-Z][A-Z0-9]*_[A-Z0-9_]{2,})?/i.exec(
      all,
    );
  if (envName)
    out.push({
      kind: "env_missing",
      strength: "strong",
      text: `The error says configuration is missing${envName[1] && /[A-Z]_/.test(envName[1]) ? ` (${envName[1]})` : ""}.`,
    });
  return out;
}

const SYSTEM_ENV =
  /^(NODE_ENV|NEXT_RUNTIME|NEXT_PHASE|VERCEL(_\w+)?|CI|PORT|HOSTNAME|TZ|PWD|HOME|PATH|npm_\w+|NEXT_PUBLIC_VERCEL_\w+|__NEXT\w*|NIGHTSHIFT_\w+)$/;

/** `process.env.X` keys the app reads, with one file each (ignores tests and node_modules). */
export async function envKeysInCode(cwd: string): Promise<Map<string, string>> {
  // git grep: always there (ripgrep isn't on GitHub's runners), and only looks at tracked files
  const r = await exec(
    `git grep -n -o -E 'process\\.env(\\.[A-Z][A-Z0-9_]+|\\[.[A-Z][A-Z0-9_]+.\\])' -- . ':!*.test.*' ':!*.spec.*' ':!**/tests/**' ':!**/__tests__/**' | head -400`,
    { cwd, maxOut: 40_000 },
  );
  const keys = new Map<string, string>();
  for (const line of r.out.split("\n")) {
    const m = /^([^:]+):(\d+):process\.env(?:\.|\[["'])([A-Z][A-Z0-9_]+)/.exec(line.trim());
    if (m && !SYSTEM_ENV.test(m[3]) && !keys.has(m[3])) keys.set(m[3], `${m[1]}:${m[2]}`);
  }
  return keys;
}

/** Signals from Vercel: env var changes around the live deploy, keys the code uses but production lacks, error logs. */
export function vercelSignals(
  e: ErrorEvent,
  v: VercelContext,
  codeKeys: Map<string, string>,
  liveDeployAt?: string,
): Signal[] {
  const out: Signal[] = [];
  const at = Date.parse(e.at);
  const live = liveDeployAt ? Date.parse(liveDeployAt) : undefined;
  const prodEnv = v.env.filter((x) => x.target.includes("production"));

  for (const x of prodEnv) {
    const changed = Date.parse(x.updatedAt ?? x.createdAt ?? "");
    if (Number.isNaN(changed) || at - changed > 7 * 24 * 3600_000 || changed > at) continue;
    const mins = Math.round((at - changed) / 60_000);
    const used = codeKeys.get(x.key);
    const verb = x.createdAt && x.updatedAt && x.createdAt === x.updatedAt ? "added" : "changed";
    const vsDeploy =
      live === undefined
        ? ""
        : changed <= live
          ? " (before the live deploy, so the live deploy uses the new value)"
          : " (after the live deploy: only live if the var is read at runtime or after a redeploy)";
    out.push({
      kind: "env_changed",
      strength: mins <= 24 * 60 && (live === undefined || changed <= live) ? "strong" : "weak",
      text: `Env var ${x.key} was ${verb} in Vercel ${fmtAgo(mins)} before the error${vsDeploy}${used ? `; read at ${used}` : ""}.`,
    });
  }

  if (v.env.length) {
    const have = new Set(prodEnv.map((x) => x.key));
    const missing = [...codeKeys].filter(([k]) => !have.has(k) && !k.startsWith("NEXT_PUBLIC_"));
    for (const [k, where] of missing.slice(0, 5))
      out.push({
        kind: "env_missing",
        strength: "weak",
        text: `The code reads ${k} (${where}) but it is not set for production in Vercel.`,
      });
  }

  const errs = v.logs.filter((l) => l.level === "error" || (l.status ?? 0) >= 500);
  if (errs.length) {
    const top = new Map<string, number>();
    for (const l of errs) {
      const k = l.message.split("\n")[0].slice(0, 140);
      top.set(k, (top.get(k) ?? 0) + 1);
    }
    const lines = [...top]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([m, n]) => `${n}x "${m}"`);
    out.push({
      kind: "logs",
      strength: "weak",
      text: `Runtime logs around the error: ${errs.length} error lines; most common: ${lines.join("; ")}.`,
    });
  }
  return out;
}

export function formatSignals(signals: Signal[]): string {
  if (!signals.length) return "";
  return signals.map((s) => `- [${s.strength}] ${s.text}`).join("\n");
}

function fmtAgo(mins: number) {
  if (mins < 90) return `${mins} min`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)} h`;
  return `${Math.round(mins / 1440)} days`;
}
