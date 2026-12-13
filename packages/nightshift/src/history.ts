/**
 * What happened to nightshift's earlier work in this repo, so the agent can learn from it:
 * which fixes were merged as is, which were edited before merging, which were closed, and
 * what the team said in review.
 *
 * Read in the triage job (it holds the GitHub token) and handed to the agent as a file.
 * Only comments from the repo's owners, members and collaborators are kept: on a public
 * repo anyone can comment, and those comments end up in the prompt.
 */
import type { GitHub } from "./github.js";
import { redact } from "./redact.js";

export interface PastIncident {
  issue: number;
  title: string;
  fingerprint?: string;
  /** what happened to nightshift's work */
  outcome: "merged" | "merged after edits" | "closed without merging" | "PR open" | "no PR";
  pr?: number;
  /** files the merged PR changed */
  files: string[];
  /** review comments from people with write access, redacted and trimmed */
  feedback: string[];
}

export interface History {
  incidents: PastIncident[];
  /** what could not be read, e.g. "pulls: 403" */
  problems: string[];
}

interface ApiIssue { number: number; title: string; body: string | null; pull_request?: unknown }
interface ApiPull { number: number; state: string; merged_at: string | null; head: { ref: string }; title: string }
interface ApiComment { body: string | null; author_association: string; user: { type: string } | null }
interface ApiCommit { commit: { message: string } }
interface ApiFile { filename: string }

const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const FP = /<!-- nightshift:fp=([0-9a-f]{6,16}) -->/;
const MAX_PULLS = 12;

export async function fetchHistory(gh: GitHub, limit = 20): Promise<History> {
  const problems: string[] = [];
  const get = async <T>(path: string, what: string): Promise<T | undefined> => {
    try {
      return await gh.get<T>(path);
    } catch (e) {
      problems.push(`${what}: ${String((e as Error).message).match(/-> (\d+)/)?.[1] ?? "failed"}`);
      return undefined;
    }
  };

  const issues = ((await get<ApiIssue[]>(`/issues?labels=nightshift&state=all&sort=updated&per_page=${limit}`, "issues")) ?? []).filter((i) => !i.pull_request);
  const pulls = ((await get<ApiPull[]>(`/pulls?state=all&sort=updated&direction=desc&per_page=100`, "pulls")) ?? []).filter((p) => p.head.ref.startsWith("nightshift/fix-"));
  const byFp = new Map(pulls.map((p) => [p.head.ref.slice("nightshift/fix-".length), p]));

  let detailed = 0;
  const incidents: PastIncident[] = [];
  for (const i of issues) {
    const fingerprint = i.body?.match(FP)?.[1];
    const pr = fingerprint ? byFp.get(fingerprint) : undefined;
    const inc: PastIncident = { issue: i.number, title: i.title.replace(/^\[nightshift\]\s*/, ""), fingerprint, outcome: "no PR", pr: pr?.number, files: [], feedback: [] };
    if (pr) {
      inc.outcome = pr.merged_at ? "merged" : pr.state === "closed" ? "closed without merging" : "PR open";
      if (detailed++ < MAX_PULLS) {
        const [comments, reviews, commits, files] = await Promise.all([
          get<ApiComment[]>(`/issues/${pr.number}/comments?per_page=30`, "comments"),
          get<ApiComment[]>(`/pulls/${pr.number}/reviews?per_page=30`, "reviews"),
          pr.merged_at ? get<ApiCommit[]>(`/pulls/${pr.number}/commits?per_page=30`, "commits") : undefined,
          pr.merged_at ? get<ApiFile[]>(`/pulls/${pr.number}/files?per_page=30`, "files") : undefined,
        ]);
        if (pr.merged_at && (commits?.length ?? 0) > 1) inc.outcome = "merged after edits";
        inc.files = (files ?? []).map((f) => f.filename);
        inc.feedback = trustedText([...(reviews ?? []), ...(comments ?? [])]);
      }
    }
    // comments on the issue itself (e.g. "this was a config problem, not code")
    if (incidents.length < MAX_PULLS) inc.feedback.push(...trustedText((await get<ApiComment[]>(`/issues/${i.number}/comments?per_page=30`, "comments")) ?? []));
    incidents.push(inc);
  }
  return { incidents, problems: [...new Set(problems)] };
}

// nightshift's own comments (posted with a person's token when NIGHTSHIFT_PR_TOKEN is set)
const OWN = /^(## (✅|🔎|⚙️|🤷)|Seen again at |Regression: this error came back)/u;

function trustedText(comments: ApiComment[]): string[] {
  return comments
    .filter((c) => c.body?.trim() && TRUSTED.has(c.author_association) && c.user?.type !== "Bot" && !OWN.test(c.body.trim()))
    .map((c) => redact(c.body!.trim().replace(/\s+/g, " ")).slice(0, 300));
}

export interface Current {
  fingerprint?: string;
  name?: string;
  route?: string;
}

/**
 * 0 means unrelated. Related: the same error (100), or the same route (10, +5 for the same
 * error type). Unrelated incidents are left out: they cost tokens and can mislead.
 */
function relevance(i: PastIncident, c: Current): number {
  // issue titles look like "TypeError on /checkout: message"
  const [, name, route] = i.title.match(/^(\S+) on (\S+?):/) ?? [];
  if (c.fingerprint && i.fingerprint === c.fingerprint) return 100;
  if (!c.route || route !== c.route) return 0;
  return 10 + (c.name && name === c.name ? 5 : 0);
}

/** Prompt section: only earlier incidents related to this error, most related first. Usually empty. */
export function historyText(h: History | undefined, current: Current = {}): string {
  const currentFingerprint = current.fingerprint;
  return (h?.incidents ?? [])
    .filter((i) => i.outcome !== "no PR" || i.feedback.length)
    .map((i, n) => ({ i, n, s: relevance(i, current) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.n - b.n)
    .map(({ i }) => i)
    .slice(0, 5)
    .map((i) => {
      const same = i.fingerprint === currentFingerprint ? (i.outcome.startsWith("merged") ? " (same error as now: this fix did not hold)" : " (same error as now)") : "";
      const lines = [`- #${i.issue} ${i.title}${same}\n  outcome: ${i.outcome}${i.pr ? ` (PR #${i.pr})` : ""}`];
      if (i.files.length) lines.push(`  files changed: ${i.files.slice(0, 8).join(", ")}`);
      for (const f of i.feedback.slice(0, 4)) lines.push(`  team said: ${f}`);
      return lines.join("\n");
    })
    .join("\n")
    .slice(0, 6000);
}

export function parseHistory(json: string): History | undefined {
  try {
    const h = JSON.parse(json) as History;
    return Array.isArray(h.incidents) ? h : undefined;
  } catch {
    return undefined;
  }
}
