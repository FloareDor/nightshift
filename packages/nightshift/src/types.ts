/** One production error, already redacted, as it travels from the app to GitHub Actions. */
export interface ErrorEvent {
  v: 1;
  fingerprint: string;
  name: string;
  message: string;
  /** Trimmed stack trace (redacted). */
  stack: string;
  /** Error fields (code, status, type...) and the `cause` chain, redacted. Where outside failures show up. */
  cause?: string;
  digest?: string;
  path: string;
  method: string;
  routePath?: string;
  routeType?: string;
  routerKind?: string;
  renderSource?: string;
  /** Commit running in production when the error happened (VERCEL_GIT_COMMIT_SHA). */
  sha?: string;
  deploymentId?: string;
  env?: string;
  /** ISO timestamp. */
  at: string;
}

export type Verdict = "fix" | "diagnosis" | "not_code" | "unsure";

export interface Finding {
  verdict: Verdict;
  title: string;
  summary: string;
  rootCause: string;
  /** One short sentence for Slack. Optional so older saved runs still load. */
  why?: string;
  culpritCommit?: string;
  evidence: string[];
  confidence: number;
  suggestRevert?: boolean;
  testFile?: string;
}
