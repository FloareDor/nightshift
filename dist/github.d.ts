/** Tiny GitHub REST client. Issues double as our database: one issue per error group. */
export interface Issue {
    number: number;
    state: "open" | "closed";
    html_url: string;
    body: string | null;
}
export interface Deployment {
    sha: string;
    environment: string;
    created_at: string;
}
export declare class GitHub {
    private repo;
    private token;
    private api;
    constructor(repo: string, token: string, api?: string);
    private req;
    static marker(fp: string): string;
    /** Finds the issue for an error group, open or closed (closed + seen again = regression). */
    findIssue(fp: string): Promise<Issue | undefined>;
    createIssue(title: string, body: string): Promise<Issue>;
    comment(issue: number, body: string): Promise<unknown>;
    reopen(issue: number): Promise<unknown>;
    /** Vercel (and most hosts) create GitHub deployments, which gives us deploy -> commit. */
    deployments(limit?: number): Promise<Deployment[]>;
    defaultBranch(): Promise<string>;
    createPull(head: string, base: string, title: string, body: string): Promise<{
        number: number;
        html_url: string;
    }>;
}
