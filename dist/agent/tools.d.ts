import type { Finding } from "../types.js";
export interface ToolState {
    finding?: Finding;
    written: Set<string>;
}
export declare function makeTools(cwd: string, state: ToolState): {
    bash: import("ai").Tool<{
        command: string;
    }, string>;
    read_file: import("ai").Tool<{
        path: string;
        start?: number | undefined;
        end?: number | undefined;
    }, string>;
    write_file: import("ai").Tool<{
        path: string;
        content: string;
    }, string>;
    finish: import("ai").Tool<{
        verdict: "fix" | "diagnosis" | "not_code" | "unsure";
        title: string;
        summary: string;
        rootCause: string;
        evidence: string[];
        confidence: number;
        culpritCommit?: string | undefined;
        suggestRevert?: boolean | undefined;
        testFile?: string | undefined;
    }, string>;
};
