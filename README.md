<img src="https://raw.githubusercontent.com/FloareDor/nightshift/main/assets/logo.svg" width="64" alt="nightshift owl">

# Nightshift

A small open-source on-call bot for Next.js. When production throws, Nightshift finds the commit that caused it and opens a fix PR with a regression test. If the cause isn't code (an env var, a third-party outage, bad data), it says so instead of writing a fix.

No server, no dashboard, no account. Bring your own model key (Anthropic, OpenAI, or Vercel AI Gateway for any model). It runs in your GitHub Actions, and the whole thing is about 2,500 lines of TypeScript.

![nightshift: proves the fix, opens a PR, tells you in Slack, and says when it isn't a code bug](https://raw.githubusercontent.com/FloareDor/nightshift/main/assets/demo.gif)

[Full demo video (49s, with sound)](https://github.com/FloareDor/nightshift/raw/main/assets/demo.mp4). The PR and Slack cards are from real runs (nightshift's own output); the rest is animation.

```
prod error ──> instrumentation.ts hook ──> repository_dispatch ──> GitHub Actions
                (group, redact, dedupe)                              │
                                    ┌────────────────────────────────┘
                                    ▼
          triage ─────────────> investigate ─────────────> publish
     one issue per error      agent reads code, git       PR (if the gate passed)
     group; closed + seen     history and deploys,        or diagnosis on the issue,
     again = regression       writes test + fix,          then Slack
                              runs the fix gate
```

## What a fix has to prove

"The model says it fixed it" is not enough. A fix only becomes a PR if:

1. a regression test was added and real source code changed
2. nothing hides the error (empty `catch`, swallowed promise, `@ts-ignore`, `eslint-disable`)
3. no CI or config files were touched (`.github/`, `.npmrc`, ...)
4. **the new test fails without the fix** (it actually reproduces the bug)
5. **the whole suite passes with the fix**
6. the agent's confidence is at least 0.6

Anything that fails becomes a diagnosis instead: root cause, culprit commit, evidence, and the unverified patch, posted on the issue.

## Setup

Requirements: Next.js 15+ (`onRequestError`), GitHub Actions.

```bash
npx nightshift-oncall init
```

`init` finds your Next.js app (monorepos too), installs the package, writes `instrumentation.ts` and `.github/workflows/nightshift.yml`, and adds Vitest if there is no test script (fixes are proven with a test, so without one Nightshift can only diagnose). With the `gh` CLI logged in it also sets the GitHub side: your model key as a secret (hidden prompt, piped straight to `gh secret set`), `NIGHTSHIFT_MODEL`, the optional Slack webhook and Vercel token, and the "Actions can open PRs" setting. The one thing it can't create for you is the token your app uses to wake the workflow: it opens GitHub's form pre-filled (fine-grained, this repo, *Contents: read and write*) and, if the `vercel` CLI is linked, puts the token you paste into your production env.

On a fresh `create-next-app` project it takes under 10 seconds plus the token step. What it does by hand, if you'd rather:

**1. Hook** (`instrumentation.ts`, next to `app/` or in `src/`):

```ts
import { nightshift } from "nightshift-oncall/next";
export const onRequestError = nightshift();
```

**2. Hosting env** (e.g. Vercel project settings):

| variable | value |
| --- | --- |
| `NIGHTSHIFT_GITHUB_TOKEN` | fine-grained PAT, this repo only, *Contents: read and write* (only used to send `repository_dispatch`) |
| `NIGHTSHIFT_REPO` | `owner/repo`. Not needed on Vercel, where it is detected |

**3. GitHub repo settings:**

| where | name | |
| --- | --- | --- |
| secret | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `AI_GATEWAY_API_KEY` | bring your own key |
| variable | `NIGHTSHIFT_MODEL` | `anthropic:claude-sonnet-5-5` (default), `openai:gpt-5.1`, `gateway:<provider>/<model>` |
| secret | `NIGHTSHIFT_SLACK_WEBHOOK` | optional |
| secret + variables | `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` | optional: env var changes, deploys and runtime logs (see below) |
| secret | `NIGHTSHIFT_PR_TOKEN` | optional PAT. PRs opened with `GITHUB_TOKEN` don't trigger your CI |
| variable | `NIGHTSHIFT_TEST_CMD` | optional, overrides the detected test command |
| Actions → General | *Allow GitHub Actions to create and approve pull requests* | on, unless you use `NIGHTSHIFT_PR_TOKEN` |

Check the hook locally with `NIGHTSHIFT_DRY_RUN=1 next start`: errors are logged as the event that would be sent.

## Not a code bug

A wrong fix for a config problem is worse than no fix, so before the agent starts Nightshift collects what points outside the code:

- **The error itself.** The hook records the error's `code`, `status`, `type` and its `cause` chain. That is where a Stripe 401, an `ECONNREFUSED`, a Postgres `53300` or a 429 shows up.
- **Vercel** (with `VERCEL_TOKEN`): env vars changed around the live deploy, keys your code reads that production doesn't have, production deploys, and runtime logs from around the error (also available to the agent as a `logs` tool). Only key names and timestamps are read, never values. The token stays in the triage job; the agent gets a file.

A strong signal that explains the error means verdict `not_code`: the Slack message names the service or setting, and no PR is opened.

## Source maps

Production stack traces point into minified chunks (`.next/server/chunks/ssr/x._.js:1:998`). Next builds are deterministic, so the investigate job rebuilds the live commit with server source maps turned on (your `next.config` is wrapped for the build and restored after) and maps the frames back to `lib/money.ts:2`. If the rebuilt chunk names don't match production, the trace is left alone. `NIGHTSHIFT_SOURCEMAPS=0` turns it off.

## Revert first

When the culprit commit shipped in the live deploy, wasn't in the deploy before, and `git revert` applies cleanly (checked in a throwaway worktree), the Slack message leads with "Revert abc123 first". Otherwise it doesn't say it.

## What leaves your app

Only what the hook sends: error name, message and stack (redacted), route, method, path (sensitive query params redacted), commit sha, timestamp. Emails, card numbers (Luhn-checked), JWTs, API keys for common providers, bearer tokens, database URLs and long random strings are stripped before sending. Each error group is sent at most once per 30 minutes, at most 20 times an hour per instance. Redirects and `notFound()` are ignored.

## Security model

The error message is attacker-influenced text and the agent runs code, so:

- The workflow uses three jobs on separate machines. The agent's job has `contents: read` and only the model key. The job that can push never runs code from your repo; it applies the patch and opens the PR.
- The checkout uses `persist-credentials: false`. The agent's shell gets an env without tokens, keys or git credential config, and `git push` is refused.
- The dispatch payload is validated (fingerprint and sha formats) before anything reaches a shell or a branch name.
- Patches touching CI/config files are rejected in the gate and checked again before pushing.
- Nightshift opens PRs. It never merges.

Known limits: the investigate job has network access and holds the model key, so a successful prompt injection could leak that key. Use a key with a spend limit.

## Commands

```
nightshift init [--yes] [--app DIR]           set up this repo
nightshift run --event FILE [--dry-run]       everything locally, in one process
nightshift triage | investigate | publish     the three workflow jobs
nightshift slack --in DIR [--post]            preview the Slack message for a saved run
nightshift bench capture | run | report       run the incident benchmark (examples/shop/bench)
```

`nightshift run` without `GITHUB_TOKEN`/`GITHUB_REPOSITORY` is a dry run: it investigates the current checkout and prints the report.

## Try it on the example

```bash
pnpm install && pnpm build
examples/shop/scripts/make-demo-repo.sh /tmp/demo
cd /tmp/demo
ANTHROPIC_API_KEY=... node <this repo>/packages/nightshift/dist/cli.js run \
  --event <this repo>/examples/shop/scripts/demo-event.json --dry-run
```

The shop crashes on `/checkout?coupon=SAVE10`. The crash is in `formatPrice`, but the bug is a data commit two deploys back.

## Status

Server errors only (no browser errors yet). Next.js only.

## License

MIT
