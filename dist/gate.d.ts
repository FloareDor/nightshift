/** Paths a fix must never touch: CI config runs with repo secrets once the branch is pushed. */
export declare const FORBIDDEN_PATH: RegExp;
export interface GateResult {
    ok: boolean;
    reasons: string[];
    changed: string[];
    diff: string;
    proof: string;
}
export declare function detectTestCommand(cwd: string): string | undefined;
export declare function changedFiles(cwd: string): Promise<string[]>;
export declare function fullDiff(cwd: string): Promise<string>;
export declare function checkFix(cwd: string): Promise<GateResult>;
