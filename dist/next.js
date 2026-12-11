/**
 * The only code that runs inside the user's app.
 *
 *   // instrumentation.ts
 *   import { nightshift } from "nightshift/next";
 *   export const onRequestError = nightshift();
 *
 * On a server error it groups, redacts, and (for a group it has not reported
 * recently) sends ONE repository_dispatch to GitHub. GitHub Actions does the rest.
 * It must never throw and never slow the request down much.
 */
import { fingerprint } from "./fingerprint.js";
import { redact, redactPath } from "./redact.js";
const IGNORED_DIGESTS = /^(NEXT_REDIRECT|NEXT_NOT_FOUND|NEXT_HTTP_ERROR_FALLBACK|DYNAMIC_SERVER_USAGE|BAILOUT_TO_CLIENT_SIDE_RENDERING)/;
export function nightshift(opts = {}) {
    const seen = new Map();
    let windowStart = Date.now();
    let sentThisWindow = 0;
    const dedupeMs = opts.dedupeMs ?? 30 * 60_000;
    const maxPerHour = opts.maxPerHour ?? 20;
    const send = opts.send ?? sendDispatch;
    return async function onRequestError(err, request, context = {}) {
        try {
            const env = process.env;
            if (env.NODE_ENV === "development" && !opts.dev && env.NIGHTSHIFT_DEV !== "1")
                return;
            const repo = opts.repo ?? env.NIGHTSHIFT_REPO ?? (env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG ? `${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}` : undefined);
            const token = opts.token ?? env.NIGHTSHIFT_GITHUB_TOKEN;
            const dryRun = env.NIGHTSHIFT_DRY_RUN === "1";
            if (!dryRun && (!repo || !token))
                return;
            const e = toError(err);
            const digest = err?.digest;
            if (digest && IGNORED_DIGESTS.test(digest))
                return;
            const fp = fingerprint(e.name, e.message, e.stack, context.routePath);
            const now = Date.now();
            const last = seen.get(fp);
            if (last && now - last < dedupeMs)
                return;
            if (now - windowStart > 3_600_000) {
                windowStart = now;
                sentThisWindow = 0;
            }
            if (sentThisWindow >= maxPerHour)
                return;
            seen.set(fp, now);
            sentThisWindow++;
            if (seen.size > 500)
                seen.delete(seen.keys().next().value);
            const event = {
                v: 1,
                fingerprint: fp,
                name: e.name,
                message: redact(e.message).slice(0, 1000),
                stack: redact(e.stack).slice(0, 3500),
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
                console.log(`[nightshift] would dispatch: ${JSON.stringify({ event_type: "nightshift-error", client_payload: { e: event } })}`);
                return;
            }
            await send(event, repo, token);
        }
        catch {
            // never break the user's app because of us
        }
    };
}
function toError(err) {
    if (err instanceof Error)
        return { name: err.name, message: err.message, stack: err.stack ?? "" };
    if (typeof err === "object" && err && "message" in err) {
        const o = err;
        return { name: o.name ?? "Error", message: String(o.message ?? ""), stack: o.stack ?? "" };
    }
    return { name: "NonError", message: String(err), stack: "" };
}
export async function sendDispatch(event, repo, token) {
    await fetch(`https://api.github.com/repos/${repo}/dispatches`, {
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
}
