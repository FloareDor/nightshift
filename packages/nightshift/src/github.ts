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

export class GitHub {
  constructor(
    private repo: string,
    private token: string,
    private api = "https://api.github.com",
  ) {}

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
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
    if (!res.ok) throw new Error(`GitHub ${method} ${path} -> ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  /** Any call under /repos/{repo}. */
  call<T>(method: string, path: string, body?: unknown): Promise<T> {
    return this.req<T>(method, `/repos/${this.repo}${path}`, body);
  }

  static marker(fp: string) {
    return `<!-- nightshift:fp=${fp} -->`;
  }

  /** Finds the issue for an error group, open or closed (closed + seen again = regression). */
  async findIssue(fp: string): Promise<Issue | undefined> {
    for (const state of ["open", "closed"] as const) {
      const issues = await this.req<Issue[]>(
        "GET",
        `/repos/${this.repo}/issues?labels=nightshift&state=${state}&per_page=100`,
      );
      const hit = issues.find((i) => i.body?.includes(GitHub.marker(fp)));
      if (hit) return hit;
    }
    return undefined;
  }

  createIssue(title: string, body: string) {
    return this.req<Issue>("POST", `/repos/${this.repo}/issues`, { title, body, labels: ["nightshift"] });
  }

  comment(issue: number, body: string) {
    return this.req("POST", `/repos/${this.repo}/issues/${issue}/comments`, { body });
  }

  reopen(issue: number) {
    return this.req("PATCH", `/repos/${this.repo}/issues/${issue}`, { state: "open" });
  }

  /** Vercel (and most hosts) create GitHub deployments, which gives us deploy -> commit. */
  async deployments(limit = 15): Promise<Deployment[]> {
    try {
      return await this.req<Deployment[]>("GET", `/repos/${this.repo}/deployments?per_page=${limit}`);
    } catch {
      return [];
    }
  }

  async defaultBranch(): Promise<string> {
    const r = await this.req<{ default_branch: string }>("GET", `/repos/${this.repo}`);
    return r.default_branch;
  }

  createPull(head: string, base: string, title: string, body: string) {
    return this.req<{ number: number; html_url: string }>("POST", `/repos/${this.repo}/pulls`, {
      head,
      base,
      title,
      body,
      draft: false,
    });
  }
}
