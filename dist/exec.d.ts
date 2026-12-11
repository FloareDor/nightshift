export interface ExecResult {
    code: number;
    out: string;
    timedOut: boolean;
}
/**
 * Env for anything the agent runs. The error payload is untrusted (it can contain
 * attacker-controlled text), so the agent's shell never sees our credentials.
 */
export declare function scrubbedEnv(): NodeJS.ProcessEnv;
export declare function exec(command: string, opts: {
    cwd: string;
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
    maxOut?: number;
}): Promise<ExecResult>;
export declare function stripAnsi(s: string): string;
/** Keep head and tail: errors are usually at the end, context at the start. */
export declare function truncate(s: string, max: number): string;
