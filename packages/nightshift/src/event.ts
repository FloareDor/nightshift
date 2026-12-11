/**
 * Parsing the repository_dispatch payload. Anyone holding the dispatch token can
 * send one, and the message/stack can contain attacker-controlled text, so every
 * field that ends up in a branch name, a shell command or a git ref is validated.
 */
import { readFileSync } from "node:fs";
import type { Deployment } from "./github.js";
import type { ErrorEvent } from "./types.js";

const FINGERPRINT = /^[0-9a-f]{8}$/;
const SHA = /^[0-9a-f]{7,40}$/;

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

function optStr(v: unknown, max: number): string | undefined {
  return typeof v === "string" && v ? v.slice(0, max) : undefined;
}

export function parseEvent(raw: unknown): ErrorEvent {
  const e = (raw ?? {}) as Record<string, unknown>;
  if (e.v !== 1) throw new Error(`unsupported event version ${JSON.stringify(e.v)}`);
  if (typeof e.fingerprint !== "string" || !FINGERPRINT.test(e.fingerprint)) throw new Error("invalid fingerprint");
  const sha = optStr(e.sha, 40);
  const at = str(e.at, 40);
  if (Number.isNaN(Date.parse(at))) throw new Error("invalid timestamp");
  return {
    v: 1,
    fingerprint: e.fingerprint,
    name: str(e.name, 100) || "Error",
    message: str(e.message, 1000),
    stack: str(e.stack, 3500),
    cause: optStr(e.cause, 1200),
    digest: optStr(e.digest, 200),
    path: str(e.path, 500),
    method: str(e.method, 10),
    routePath: optStr(e.routePath, 300),
    routeType: optStr(e.routeType, 50),
    routerKind: optStr(e.routerKind, 50),
    renderSource: optStr(e.renderSource, 100),
    sha: sha && SHA.test(sha) ? sha : undefined,
    deploymentId: optStr(e.deploymentId, 100),
    env: optStr(e.env, 50),
    at: new Date(at).toISOString(),
  };
}

/** Reads the event from a file: either a GitHub event (client_payload.e) or a bare ErrorEvent. */
export function readEventFile(path: string): ErrorEvent {
  const json = JSON.parse(readFileSync(path, "utf8"));
  return parseEvent(json?.client_payload?.e ?? json);
}

/** Deployments handed from the triage job to the investigate job (only the fields we use). */
export function parseDeployments(raw: string | undefined): Deployment[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list
      .filter((d) => d && typeof d.sha === "string" && SHA.test(d.sha))
      .map((d) => ({ sha: d.sha, environment: String(d.environment ?? ""), created_at: String(d.created_at ?? "") }));
  } catch {
    return [];
  }
}
