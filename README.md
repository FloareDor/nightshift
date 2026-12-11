<img src="https://raw.githubusercontent.com/FloareDor/nightshift/main/assets/logo.svg" width="64" alt="nightshift owl">

# nightshift

[![npm](https://img.shields.io/npm/v/nightshift-oncall)](https://www.npmjs.com/package/nightshift-oncall) [![ci](https://github.com/FloareDor/nightshift/actions/workflows/ci.yml/badge.svg)](https://github.com/FloareDor/nightshift/actions/workflows/ci.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**An open-source on-call agent for Next.js.** When production throws, nightshift finds the commit that caused it and opens a fix PR with a regression test. If the cause isn't code (an env var, a third-party outage, bad data), it says so instead of writing a fix.

It runs in your repo's GitHub Actions, and you pick the model: your Claude plan, or an API key for Anthropic, OpenAI, or any model on Vercel AI Gateway. There's nothing to sign up for. About 2,700 lines of TypeScript.

![nightshift: proves the fix, opens a PR, tells you in Slack, and says when it isn't a code bug](https://raw.githubusercontent.com/FloareDor/nightshift/main/assets/demo.gif)

[Full demo video (44s, with sound)](https://github.com/FloareDor/nightshift/raw/main/assets/demo.mp4). The PR and Slack cards are from real runs (nightshift's own output); the rest is animation.

## Quick start

Needs Next.js 15+ and GitHub Actions.

```bash
npx nightshift-oncall init
```

`init` finds your Next.js app (monorepos too) and:

- writes `instrumentation.ts` and `.github/workflows/nightshift.yml`, and installs the package
- adds Vitest if you have no test script (fixes are proven with a test; without one, nightshift can only diagnose)
- with the `gh` CLI logged in: stores your model key or [Claude plan token](#use-your-claude-plan) as a secret (hidden prompt, piped straight to `gh secret set`), sets `NIGHTSHIFT_MODEL`, the optional Slack webhook and Vercel token, and turns on "Actions can open PRs"

The one manual step is the token your app uses to wake the workflow. `init` opens GitHub's form pre-filled (fine-grained, this repo, *Contents: read and write*), and if the `vercel` CLI is linked, puts the token you paste into your production env.

On a fresh `create-next-app` project it takes under 10 seconds plus the token step. To set it up by hand, see [Configuration](#configuration).

## How it works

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

1. **Catch.** Next.js calls `onRequestError` in `instrumentation.ts` on every server error. nightshift redacts it, fingerprints it so one bug is one event, and sends a single `repository_dispatch`. Nothing else runs in your app.
2. **Triage.** One issue per error group; a closed issue that fires again is a regression. Pulls deploys, env var changes and logs from Vercel if configured.
3. **Investigate.** One agent with plain tools (git, grep, read and write files, logs) and a token budget. It checks 2–3 possible causes against the evidence before picking one, then writes a test and a fix.
4. **Publish.** A PR if the fix passed the gate below, otherwise a diagnosis on the issue. Then Slack.

## What a fix has to prove

"The model says it fixed it" is not enough. A fix only becomes a PR if:

1. a regression test was added and real source code changed
2. nothing hides the error (empty `catch`, swallowed promise, `@ts-ignore`, `eslint-disable`)
3. no CI or config files were touched (`.github/`, `.npmrc`, ...)
4. **the new test fails without the fix** (it actually reproduces the bug)
5. **the whole suite passes with the fix**
6. the agent's confidence is at least 0.6

Anything that fails becomes a diagnosis instead: root cause, culprit commit, evidence and the unverified patch, posted on the issue.

## Not a code bug

A wrong fix for a config problem is worse than no fix, so before the agent starts, nightshift collects what points outside the code:

- **The error itself.** The hook records the error's `code`, `status`, `type` and `cause` chain. That's where a Stripe 401, an `ECONNREFUSED`, a Postgres `53300` or a 429 shows up.
- **Vercel** (with `VERCEL_TOKEN`): env vars changed around the live deploy, keys your code reads that production doesn't have, production deploys, and runtime logs from around the error (also available to the agent as a `logs` tool). Only key names and timestamps are read, never values.

A strong signal that explains the error means verdict `not_code`: the Slack message names the service or setting, and no PR is opened.

## Source maps

Production stack traces point into minified chunks (`.next/server/chunks/ssr/x._.js:1:998`). Next builds are deterministic, so the investigate job rebuilds the live commit with server source maps on (your `next.config` is wrapped for the build and restored after) and maps the frames back to `lib/money.ts:2`. If the rebuilt chunk names don't match production, the trace is left alone. `NIGHTSHIFT_SOURCEMAPS=0` turns it off.

## Revert first

When the culprit commit shipped in the live deploy, wasn't in the deploy before, and `git revert` applies cleanly (checked in a throwaway worktree), the Slack message leads with "Revert abc123 first". Otherwise it doesn't say it.

## Use your Claude plan

No API key? Use your Claude Pro or Max plan. Then the investigation runs in the official Claude Code CLI instead of nightshift's own agent loop, and counts against your plan's usage limits, not API billing.

```bash
claude setup-token        # prints a long-lived token for your plan
npx nightshift-oncall init       # paste it when asked for a key
```

Or by hand: save the token as the repo secret `CLAUDE_CODE_OAUTH_TOKEN`. If it's your only model secret, nightshift picks the Claude Code engine automatically; to choose a model, set `NIGHTSHIFT_MODEL=claude-code:opus` (or `claude-code:sonnet`).

What stays the same: the context nightshift collects, the prompt, and the gate. Claude Code's fix still has to pass the same failing-then-passing test check before it becomes a PR. What changes:

- The workflow installs Claude Code and its sandbox (`bubblewrap`, `socat`) in the investigate job.
- Claude Code gets only file and shell tools: no web, no MCP servers, no permission prompts, and `git push` is denied. It runs with `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, so the commands it runs don't see your token.
- The token belongs to your whole plan, not to a capped key. The same known limit as below applies: treat the investigate job as able to leak it, and `claude setup-token` again if you ever need to revoke it.
- nightshift never sees a login flow and sends the token nowhere: your secret goes to the unmodified CLI on your own runner. Plan limits assume ordinary individual use, so this fits a repo with a few production errors a day, not a firehose.

## Security

The error message is attacker-influenced text and the agent runs code, so:

- **Three jobs, three permission sets.** Triage holds the Vercel token and hands the agent a file. The agent's job has `contents: read` and only the model key (or Claude plan token). The job that can push never runs code from your repo; it applies the patch and opens the PR.
- **No credentials in the agent's shell.** The checkout uses `persist-credentials: false`, the shell env has no tokens, keys or git credential config, and `git push` is refused.
- **Validated input.** The dispatch payload (fingerprint and sha formats) is checked before anything reaches a shell or a branch name.
- **Config is off limits.** Patches touching CI or config files are rejected in the gate and checked again before pushing.
- **It never merges.** nightshift opens PRs; you decide.

**What leaves your app:** only what the hook sends: error name, message and stack (redacted), route, method, path (sensitive query params redacted), commit sha and timestamp. Emails, card numbers (Luhn-checked), JWTs, common provider API keys, bearer tokens, database URLs and long random strings are stripped first. Each error group is sent at most once per 30 minutes, and at most 20 times an hour per instance. Redirects and `notFound()` are ignored.

**Known limit:** the investigate job has network access and holds the model key, so a successful prompt injection could leak that key. Use a key with a spend limit.

## Configuration

What `init` sets up, if you'd rather do it by hand.

**1. Hook** (`instrumentation.ts`, next to `app/` or in `src/`):

```ts
import { nightshift } from "nightshift-oncall/next";
export const onRequestError = nightshift();
```

Check it locally with `NIGHTSHIFT_DRY_RUN=1 next start`: errors are logged as the event that would be sent.

**2. Hosting env** (e.g. Vercel project settings):

| variable | value |
| --- | --- |
| `NIGHTSHIFT_GITHUB_TOKEN` | fine-grained PAT, this repo only, *Contents: read and write* (only used to send `repository_dispatch`) |
| `NIGHTSHIFT_REPO` | `owner/repo`. Not needed on Vercel, where it is detected |

**3. GitHub repo settings:**

| where | name | |
| --- | --- | --- |
| secret | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `AI_GATEWAY_API_KEY` | bring your own key |
| secret | `CLAUDE_CODE_OAUTH_TOKEN` | or [your Claude plan](#use-your-claude-plan), from `claude setup-token` |
| variable | `NIGHTSHIFT_MODEL` | `anthropic:claude-sonnet-5-5` (default), `openai:gpt-5.1`, `gateway:<provider>/<model>`, `claude-code[:<model>]` |
| secret | `NIGHTSHIFT_SLACK_WEBHOOK` | optional |
| secret + variables | `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` | optional: env var changes, deploys and runtime logs |
| secret | `NIGHTSHIFT_PR_TOKEN` | optional PAT. PRs opened with `GITHUB_TOKEN` don't trigger your CI |
| variable | `NIGHTSHIFT_TEST_CMD` | optional, overrides the detected test command |
| Actions → General | *Allow GitHub Actions to create and approve pull requests* | on, unless you use `NIGHTSHIFT_PR_TOKEN` |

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

## Make it yours

nightshift is deliberately simple: one agent loop, five tools, one gate. What runs in your repo lives in places you own:

- **The workflow is one file,** `.github/workflows/nightshift.yml`. After `init` it's yours: change when it runs, add a job, run your own checks before the PR opens.
- **Team playbooks:** markdown files in `.nightshift/playbooks/` are added to the agent's prompt (up to 8,000 characters). For example: "payment errors: check the Stripe status page first", or "never edit `db/migrations`".
- **The engine:** `NIGHTSHIFT_MODEL` picks the model, or `claude-code` to run [Claude Code](#use-your-claude-plan) instead of nightshift's own loop.
- **The code:** the agent is about 800 lines in [`packages/nightshift/src/agent/`](packages/nightshift/src/agent). If you want a different loop, more tools or several agents, fork it. Keep the gate ([`gate.ts`](packages/nightshift/src/gate.ts)): it's what stops a wrong fix from becoming a PR.

## Status

Early. Server errors only (no browser errors yet), Next.js only. Issues and "it broke on my app" reports are very welcome.

## License

MIT
