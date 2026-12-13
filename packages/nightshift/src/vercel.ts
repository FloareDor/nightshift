// biome-ignore-all lint/suspicious/noExplicitAny: these read JSON from the Vercel API or a job artifact; every field is checked or coerced where it is used
/**
 * What Vercel knows that git doesn't: env var changes, production deploys, runtime logs.
 *
 * Runs in the triage job (the only one holding VERCEL_TOKEN) and is handed to the agent's job as a
 * file, so the agent never sees the token. Env var VALUES are never requested or stored: only key
 * names, targets and timestamps. Log lines are redacted like everything else.
 */

import type { Deployment } from "./github.js";
import { redact } from "./redact.js";
import type { ErrorEvent } from "./types.js";

export interface VercelEnvVar {
  key: string;
  target: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface VercelDeployment {
  id: string;
  url?: string;
  sha?: string;
  created_at: string;
  state?: string;
}

export interface LogLine {
  t: string;
  level?: string;
  path?: string;
  status?: number;
  message: string;
}

export interface VercelContext {
  project: string;
  fetchedAt: string;
  deployments: VercelDeployment[];
  env: VercelEnvVar[];
  logs: LogLine[];
  /** What could not be fetched, and why (e.g. "logs: 403"). */
  problems: string[];
}

export interface VercelOptions {
  token: string;
  project: string;
  team?: string;
  api?: string;
  fetchImpl?: typeof fetch;
  /** How long to read the runtime log stream. */
  logReadMs?: number;
}

export async function fetchVercelContext(event: ErrorEvent, o: VercelOptions): Promise<VercelContext> {
  const api = o.api ?? "https://api.vercel.com";
  const f = o.fetchImpl ?? fetch;
  const q = (extra: Record<string, string> = {}) => {
    const p = new URLSearchParams({ ...extra, ...(o.team ? { teamId: o.team } : {}) });
    return p.toString() ? `?${p}` : "";
  };
  const get = (path: string, signal?: AbortSignal) =>
    f(`${api}${path}`, {
      headers: { authorization: `Bearer ${o.token}`, "user-agent": "nightshift" },
      signal: signal ?? AbortSignal.timeout(15_000),
    });
  const ctx: VercelContext = {
    project: o.project,
    fetchedAt: new Date().toISOString(),
    deployments: [],
    env: [],
    logs: [],
    problems: [],
  };
  const proj = encodeURIComponent(o.project);

  try {
    const r = await get(`/v6/deployments${q({ projectId: o.project, target: "production", limit: "20" })}`);
    if (!r.ok) throw new Error(String(r.status));
    const j = (await r.json()) as { deployments?: any[] };
    ctx.deployments = (j.deployments ?? []).map((d) => ({
      id: String(d.uid ?? d.id ?? ""),
      url: d.url ? String(d.url) : undefined,
      sha: typeof d.meta?.githubCommitSha === "string" ? d.meta.githubCommitSha : undefined,
      created_at: new Date(Number(d.created ?? d.createdAt ?? 0)).toISOString(),
      state: d.state ?? d.readyState,
    }));
  } catch (e) {
    ctx.problems.push(`deployments: ${msg(e)}`);
  }

  try {
    // no decrypt parameter: values stay encrypted, and we drop them anyway
    const r = await get(`/v10/projects/${proj}/env${q()}`);
    if (!r.ok) throw new Error(String(r.status));
    const j = (await r.json()) as { envs?: any[] };
    ctx.env = (j.envs ?? []).map((v) => ({
      key: String(v.key),
      target: Array.isArray(v.target) ? v.target.map(String) : v.target ? [String(v.target)] : [],
      createdAt: v.createdAt ? new Date(Number(v.createdAt)).toISOString() : undefined,
      updatedAt: v.updatedAt ? new Date(Number(v.updatedAt)).toISOString() : undefined,
    }));
  } catch (e) {
    ctx.problems.push(`env: ${msg(e)}`);
  }

  const dep =
    event.deploymentId ??
    ctx.deployments.find((d) => d.sha && event.sha && d.sha.startsWith(event.sha))?.id ??
    ctx.deployments[0]?.id;
  if (dep) {
    try {
      ctx.logs = await readLogs(
        get,
        `/v1/projects/${proj}/deployments/${encodeURIComponent(dep)}/runtime-logs${q()}`,
        event,
        o.logReadMs ?? 8000,
      );
    } catch (e) {
      ctx.problems.push(`logs: ${msg(e)}`);
    }
  } else ctx.problems.push("logs: no deployment id");

  return ctx;
}

/** The endpoint streams NDJSON. Read for a few seconds, keep lines near the error. */
async function readLogs(
  get: (p: string, s?: AbortSignal) => Promise<Response>,
  path: string,
  event: ErrorEvent,
  readMs: number,
): Promise<LogLine[]> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), readMs);
  const at = Date.parse(event.at);
  const out: LogLine[] = [];
  let text = "";
  try {
    const r = await get(path, ac.signal);
    if (!r.ok) throw new Error(String(r.status));
    if (!r.body) return [];
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    while (out.length < 2000) {
      const { done, value } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      for (let nl = text.indexOf("\n"); nl >= 0; nl = text.indexOf("\n")) {
        const line = text.slice(0, nl).trim();
        text = text.slice(nl + 1);
        const l = parseLogLine(line);
        if (l) out.push(l);
      }
    }
  } catch (e) {
    if (!ac.signal.aborted) throw e;
  } finally {
    clearTimeout(timer);
  }
  const tail = parseLogLine(text.trim());
  if (tail) out.push(tail);
  return out.filter((l) => Math.abs(Date.parse(l.t) - at) <= 20 * 60_000 || Number.isNaN(Date.parse(l.t))).slice(-400);
}

export function parseLogLine(line: string): LogLine | undefined {
  if (!line) return undefined;
  try {
    const j = JSON.parse(line);
    const ts = Number(j.timestampInMs ?? j.timestamp ?? 0);
    return {
      t: ts ? new Date(ts).toISOString() : "",
      level: j.level,
      path: j.requestPath,
      status: j.responseStatusCode ? Number(j.responseStatusCode) : undefined,
      message: redact(String(j.message ?? "")).slice(0, 600),
    };
  } catch {
    return undefined;
  }
}

/** Vercel production deploys in the shape the timeline uses. */
export function asDeployments(v: VercelContext | undefined): Deployment[] {
  return (v?.deployments ?? [])
    .filter((d) => d.sha && (!d.state || d.state === "READY"))
    .map((d) => ({ sha: d.sha!, environment: "production", created_at: d.created_at }));
}

export function parseVercelContext(raw: string): VercelContext | undefined {
  try {
    const j = JSON.parse(raw);
    if (!j || typeof j !== "object") return undefined;
    const arr = (x: unknown) => (Array.isArray(x) ? x : []);
    return {
      project: String(j.project ?? ""),
      fetchedAt: String(j.fetchedAt ?? ""),
      deployments: arr(j.deployments)
        .filter((d: any) => typeof d?.created_at === "string")
        .map((d: any) => ({
          id: String(d.id ?? ""),
          url: d.url,
          sha: typeof d.sha === "string" && /^[0-9a-f]{7,40}$/.test(d.sha) ? d.sha : undefined,
          created_at: d.created_at,
          state: d.state,
        })),
      env: arr(j.env)
        .filter((v: any) => typeof v?.key === "string")
        .map((v: any) => ({
          key: v.key.slice(0, 200),
          target: arr(v.target).map(String),
          createdAt: v.createdAt,
          updatedAt: v.updatedAt,
        })),
      logs: arr(j.logs).map((l: any) => ({
        t: String(l?.t ?? ""),
        level: l?.level,
        path: l?.path,
        status: l?.status,
        message: redact(String(l?.message ?? "")).slice(0, 600),
      })),
      problems: arr(j.problems).map(String),
    };
  } catch {
    return undefined;
  }
}

function msg(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
