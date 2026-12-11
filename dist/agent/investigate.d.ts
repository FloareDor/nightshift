import { type LanguageModel } from "ai";
import { type GateResult } from "../gate.js";
import { GitHub, type Deployment } from "../github.js";
import type { ErrorEvent, Finding } from "../types.js";
export interface TriageResult {
    /** Set when an open issue already covers this error group. */
    skip: boolean;
    issueNumber?: number;
    issueUrl?: string;
    regression: boolean;
}
/** One issue per error group. Open issue = already handled. Closed issue seen again = regression. */
export declare function triage(gh: GitHub, event: ErrorEvent, log?: (m: string) => void): Promise<TriageResult>;
export interface AnalyzeOptions {
    event: ErrorEvent;
    cwd: string;
    model: LanguageModel;
    deployments?: Deployment[];
    maxSteps?: number;
    maxTokens?: number;
    log?: (msg: string) => void;
}
/** Everything the publish step needs. Serializable, so it can travel between jobs as an artifact. */
export interface Analysis {
    finding: Finding;
    gate?: GateResult;
    /** Full, untruncated `git diff --binary` of what the agent changed (empty if nothing). */
    patch: string;
    steps: number;
    tokens: number;
}
export declare const MIN_CONFIDENCE_FOR_PR = 0.6;
/** Runs the agent and the fix gate. Needs no GitHub credentials, and must not be given any. */
export declare function analyze(o: AnalyzeOptions): Promise<Analysis>;
export interface PublishOptions {
    event: ErrorEvent;
    analysis: Analysis;
    /** Clean checkout of the same commit the analysis ran on (or the analysis checkout itself). */
    cwd: string;
    github: GitHub;
    /** Client used to open the PR. Defaults to `github`. A PAT here makes the PR trigger CI. */
    prGithub?: GitHub;
    repo: string;
    /** Token used only to push the fix branch. Never given to the agent. */
    pushToken?: string;
    issueNumber?: number;
    issueUrl?: string;
    regression?: boolean;
    slackWebhook?: string;
    log?: (msg: string) => void;
}
/**
 * Opens the PR (if the gate passed) and reports. Runs no code from the repo:
 * it only applies the patch, commits and pushes.
 */
export declare function publish(o: PublishOptions): Promise<{
    prUrl?: string;
    finding: Finding;
}>;
export interface InvestigateOptions extends AnalyzeOptions {
    repo?: string;
    github?: GitHub;
    pushToken?: string;
    slackWebhook?: string;
    /** Don't create issues, branches, PRs or Slack posts. Just print. */
    dryRun?: boolean;
}
export interface InvestigateResult {
    skipped?: "duplicate";
    finding?: Finding;
    gate?: GateResult;
    prUrl?: string;
    issueUrl?: string;
    regression?: boolean;
    steps: number;
    tokens: number;
}
/**
 * All phases in one process. For local runs (`nightshift run`) and tests.
 * In GitHub Actions the phases run as separate jobs so the agent never shares a
 * machine with a write token (see templates/nightshift.yml).
 */
export declare function investigate(o: InvestigateOptions): Promise<InvestigateResult>;
