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
interface NextRequestInfo {
    path: string;
    method: string;
    headers: Record<string, string | string[] | undefined>;
}
interface NextErrorContext {
    routerKind?: string;
    routePath?: string;
    routeType?: string;
    renderSource?: string;
}
export declare function nightshift(opts?: NightshiftOptions): (err: unknown, request: NextRequestInfo, context?: NextErrorContext) => Promise<void>;
export declare function sendDispatch(event: ErrorEvent, repo: string, token: string): Promise<void>;
export {};
