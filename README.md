<img src="assets/logo.svg" width="64" alt="nightshift owl">

# Nightshift

A small open-source on-call bot for Next.js, built to read, fork and tinker with. When production throws, Nightshift finds the commit that caused it and opens a fix PR with a regression test. If the cause isn't code (an env var, a third-party outage, bad data), it says so instead of writing a fix.

No server, no dashboard, no account. Bring your own model key (Anthropic, OpenAI, or Vercel AI Gateway for any model). It runs in your GitHub Actions, and the whole thing is about 1,500 lines of TypeScript.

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

Requirements: Next.js 15+ (`onRequestError`), a test command (`npm test` or `NIGHTSHIFT_TEST_CMD`), GitHub Actions.

```bash
npm i nightshift
npx nightshift init      # writes .github/workflows/nightshift.yml
```

**1. Hook** (`instrumentation.ts`, next to `app/` or in `src/`):

```ts
import { nightshift } from "nightshift/next";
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
| secret | `ANTHROPIC_API_KEY` | or `OPENAI_API_KEY` plus variable `NIGHTSHIFT_MODEL=openai:<model>` |
| secret | `NIGHTSHIFT_SLACK_WEBHOOK` | optional |
| secret | `NIGHTSHIFT_PR_TOKEN` | optional PAT. PRs opened with `GITHUB_TOKEN` don't trigger your CI |
| variable | `NIGHTSHIFT_MODEL` | optional, default `anthropic:claude-sonnet-5-5` |
| variable | `NIGHTSHIFT_TEST_CMD` | optional, overrides the detected test command |
| Actions → General | *Allow GitHub Actions to create and approve pull requests* | on, unless you use `NIGHTSHIFT_PR_TOKEN` |

Check the hook locally with `NIGHTSHIFT_DRY_RUN=1 next start`: errors are logged as the event that would be sent.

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
nightshift init [--force]                     add the workflow
nightshift run --event FILE [--dry-run]       everything locally, in one process
nightshift triage | investigate | publish     the three workflow jobs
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

v0. Server errors only. Production builds strip function names from stack frames, so the agent works from the message, route and history (source maps are planned).

## License

MIT
