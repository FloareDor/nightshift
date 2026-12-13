/**
 * The only code that runs inside the user's app.
 *
 *   // instrumentation.ts
 *   import { nightshift } from "nightshift-oncall/next";
 *   export const onRequestError = nightshift();
 *
 * On a server error it groups, redacts, and (for a group it has not reported
 * recently) sends ONE repository_dispatch to GitHub. GitHub Actions does the rest.
 * It must never throw and never slow the request down much.
 */
import { fingerprint } from "./fingerprint.js";
import { redact, redactPath } from "./redact.js";
import type { ErrorEvent } from "./types.js";

export interface NightshiftOptions {
  /** "owner/repo". Defaults to Vercel's VERCEL_GIT_REPO_OWNER/VERCEL_GIT_REPO_SLUG. */
  repo?: string;
  /** Token with permission to send repository_dispatch (contents: write on that repo). */
  token?: string;
  /** Don't re-send the same error group within this window. Default 30 min. */
  dedupeMs?: number;
  /** Hard cap on dispatches per instance per hour. Default 20. */
  maxPerHour?: number;
  /** Report errors when NODE_ENV=development. Default false. Env NIGHTSHIFT_DRY_RUN=1 logs events instead of sending them. */
  dev?: boolean;
  /** Override the sender (tests, or other transports). */
  send?: (event: ErrorEvent, repo: string, token: string) => Promise<void>;
}

// Minimal shapes of what Next.js passes to onRequestError (Next 15+).
export interface NextRequestInfo {
  path: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
}
export interface NextErrorContext {
  routerKind?: string;
  routePath?: string;
  routeType?: string;
  renderSource?: string;
}

const IGNORED_DIGESTS =
  /^(NEXT_REDIRECT|NEXT_NOT_FOUND|NEXT_HTTP_ERROR_FALLBACK|DYNAMIC_SERVER_USAGE|BAILOUT_TO_CLIENT_SIDE_RENDERING)/;

export type OnRequestError = (err: unknown, request: NextRequestInfo, context?: NextErrorContext) => Promise<void>;

export function nightshift(opts: NightshiftOptions = {}): OnRequestError {
  const seen = new Map<string, number>();
  // a missing token or a refused dispatch would otherwise fail silently, so say so once per server
  const warned = new Set<string>();
  const warnOnce = (key: string, msg: string) => {
    if (warned.has(key)) return;
    warned.add(key);
    console.warn(`[nightshift] ${msg}`);
  };
  let windowStart = Date.now();
  let sentThisWindow = 0;

  const dedupeMs = opts.dedupeMs ?? 30 * 60_000;
  const maxPerHour = opts.maxPerHour ?? 20;
  const send = opts.send ?? sendDispatch;

  return async function onRequestError(
    err: unknown,
    request: NextRequestInfo,
    context: NextErrorContext = {},
  ): Promise<void> {
    try {
      const env = process.env;
      if (env.NODE_ENV === "development" && !opts.dev && env.NIGHTSHIFT_DEV !== "1") return;

      const repo =
        opts.repo ??
        env.NIGHTSHIFT_REPO ??
        (env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG
          ? `${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}`
          : undefined);
      const token = opts.token ?? env.NIGHTSHIFT_GITHUB_TOKEN;
      const dryRun = env.NIGHTSHIFT_DRY_RUN === "1";
      if (!dryRun && (!repo || !token)) {
        warnOnce(
          "config",
          `not sending errors: ${!repo ? "NIGHTSHIFT_REPO" : "NIGHTSHIFT_GITHUB_TOKEN"} is not set in this environment. See \`npx nightshift-oncall init\`.`,
        );
        return;
      }

      const e = toError(err);
      const digest = (err as { digest?: string })?.digest;
      if (digest && IGNORED_DIGESTS.test(digest)) return;

      const fp = fingerprint(e.name, e.message, e.stack, context.routePath);

      const now = Date.now();
      const last = seen.get(fp);
      if (last && now - last < dedupeMs) return;
      if (now - windowStart > 3_600_000) {
        windowStart = now;
        sentThisWindow = 0;
      }
      if (sentThisWindow >= maxPerHour) return;
      seen.set(fp, now);
      sentThisWindow++;
      if (seen.size > 500) seen.delete(seen.keys().next().value as string);

      const event: ErrorEvent = {
        v: 1,
        fingerprint: fp,
        name: e.name,
        message: redact(e.message).slice(0, 1000),
        stack: redact(e.stack).slice(0, 3500),
        cause: causeChain(err),
        digest,
        path: redactPath(request?.path ?? ""),
        method: request?.method ?? "",
        routePath: context.routePath,
        routeType: context.routeType,
        routerKind: context.routerKind,
        renderSource: context.renderSource,
        sha: env.VERCEL_GIT_COMMIT_SHA,
        deploymentId: env.VERCEL_DEPLOYMENT_ID,
        env: env.VERCEL_ENV ?? env.NODE_ENV,
        at: new Date(now).toISOString(),
      };

      if (dryRun) {
        console.log(
          `[nightshift] would dispatch: ${JSON.stringify({ event_type: "nightshift-error", client_payload: { e: event } })}`,
        );
        return;
      }
      await send(event, repo!, token!).catch((err: unknown) =>
        warnOnce("send", `could not wake the workflow: ${err instanceof Error ? err.message : "request failed"}`),
      );
    } catch {
      // never break the user's app because of us
    }
  };
}

const DETAIL_KEYS = [
  "code",
  "status",
  "statusCode",
  "type",
  "errno",
  "syscall",
  "hostname",
  "address",
  "port",
  "rawType",
  "clientVersion",
  "meta",
] as const;

/**
 * The fields and `cause` chain that say where an error really came from: a Stripe 401, a fetch that
 * hit ECONNREFUSED, a Prisma P1001. That is most of what tells "not a code bug" apart from a bug.
 * Example: "StripeAuthenticationError {statusCode: 401, type: StripeAuthenticationError}: Invalid API Key"
 */
export function causeChain(err: unknown, depth = 4): string | undefined {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; i < depth && cur && typeof cur === "object"; i++) {
    const o = cur as Record<string, unknown>;
    const details = DETAIL_KEYS.filter((k) => o[k] !== undefined && o[k] !== null && typeof o[k] !== "function").map(
      (k) => `${k}: ${typeof o[k] === "object" ? JSON.stringify(o[k]).slice(0, 120) : String(o[k]).slice(0, 80)}`,
    );
    const name =
      typeof o.name === "string" ? o.name : ((o.constructor as { name?: string } | undefined)?.name ?? "Error");
    if (i === 0) {
      if (details.length) parts.push(`${name} {${details.join(", ")}}`);
    } else {
      parts.push(
        `caused by ${name}${details.length ? ` {${details.join(", ")}}` : ""}: ${String(o.message ?? "").slice(0, 300)}`,
      );
    }
    cur = o.cause;
  }
  return parts.length ? redact(parts.join("\n")).slice(0, 1200) : undefined;
}

function toError(err: unknown): { name: string; message: string; stack: string } {
  if (err instanceof Error) return { name: err.name, message: err.message, stack: err.stack ?? "" };
  if (typeof err === "object" && err && "message" in err) {
    const o = err as { name?: string; message?: string; stack?: string };
    return { name: o.name ?? "Error", message: String(o.message ?? ""), stack: o.stack ?? "" };
  }
  return { name: "NonError", message: String(err), stack: "" };
}

export async function sendDispatch(event: ErrorEvent, repo: string, token: string): Promise<void> {
  const res = await fetch(`https://api.github.com/repos/${repo}/dispatches`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "nightshift",
    },
    body: JSON.stringify({ event_type: "nightshift-error", client_payload: { e: event } }),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok)
    throw new Error(
      `GitHub answered ${res.status} for ${repo}. Check that NIGHTSHIFT_GITHUB_TOKEN is a token for this repo with Contents: read and write.`,
    );
}
