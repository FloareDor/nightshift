/** Tiny GitHub REST client. Issues double as our database: one issue per error group. */
export class GitHub {
    repo;
    token;
    api;
    constructor(repo, token, api = "https://api.github.com") {
        this.repo = repo;
        this.token = token;
        this.api = api;
    }
    async req(method, path, body) {
        const res = await fetch(`${this.api}${path}`, {
            method,
            headers: {
                authorization: `Bearer ${this.token}`,
                accept: "application/vnd.github+json",
                "content-type": "application/json",
                "user-agent": "nightshift",
            },
            body: body ? JSON.stringify(body) : undefined,
        });
        if (!res.ok)
            throw new Error(`GitHub ${method} ${path} -> ${res.status}: ${(await res.text()).slice(0, 300)}`);
        return (res.status === 204 ? undefined : await res.json());
    }
    static marker(fp) {
        return `<!-- nightshift:fp=${fp} -->`;
    }
    /** Finds the issue for an error group, open or closed (closed + seen again = regression). */
    async findIssue(fp) {
        for (const state of ["open", "closed"]) {
            const issues = await this.req("GET", `/repos/${this.repo}/issues?labels=nightshift&state=${state}&per_page=100`);
            const hit = issues.find((i) => i.body?.includes(GitHub.marker(fp)));
            if (hit)
                return hit;
        }
        return undefined;
    }
    createIssue(title, body) {
        return this.req("POST", `/repos/${this.repo}/issues`, { title, body, labels: ["nightshift"] });
    }
    comment(issue, body) {
        return this.req("POST", `/repos/${this.repo}/issues/${issue}/comments`, { body });
    }
    reopen(issue) {
        return this.req("PATCH", `/repos/${this.repo}/issues/${issue}`, { state: "open" });
    }
    /** Vercel (and most hosts) create GitHub deployments, which gives us deploy -> commit. */
    async deployments(limit = 15) {
        try {
            return await this.req("GET", `/repos/${this.repo}/deployments?per_page=${limit}`);
        }
        catch {
            return [];
        }
    }
    async defaultBranch() {
        const r = await this.req("GET", `/repos/${this.repo}`);
        return r.default_branch;
    }
    createPull(head, base, title, body) {
        return this.req("POST", `/repos/${this.repo}/pulls`, { head, base, title, body, draft: false });
    }
}
