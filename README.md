<img src="https://raw.githubusercontent.com/FloareDor/nightshift/main/assets/logo.svg" width="64" alt="nightshift owl">

# nightshift

[![npm](https://img.shields.io/npm/v/nightshift-oncall)](https://www.npmjs.com/package/nightshift-oncall) [![ci](https://github.com/FloareDor/nightshift/actions/workflows/ci.yml/badge.svg)](https://github.com/FloareDor/nightshift/actions/workflows/ci.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

An open-source on-call agent for Next.js. When your app throws in production, nightshift looks for the commit that caused it and opens a PR with a regression test and a fix. If the cause isn't in the code (an env var, a third-party outage, bad data), it says so and doesn't open a PR.

It runs in your repo's GitHub Actions with your Claude plan or your own API key (Anthropic, OpenAI or Vercel AI Gateway). About 2,700 lines of TypeScript.

![nightshift demo](https://raw.githubusercontent.com/FloareDor/nightshift/main/assets/demo.gif)

[Demo video](https://github.com/FloareDor/nightshift/raw/main/assets/demo.mp4) (44s). The PR and Slack cards come from real runs. A real PR it opened: [nightshift-e2e#7](https://github.com/FloareDor/nightshift-e2e/pull/7).

## Setup

Needs Next.js 15+ and GitHub Actions.

```bash
npx nightshift-oncall init
```

This writes `instrumentation.ts` and `.github/workflows/nightshift.yml`, installs the package, and adds Vitest if you have no tests. If the `gh` CLI is logged in, it also saves your model key as a repo secret and turns on "Allow GitHub Actions to create pull requests".

You make one token by hand: the one your app uses to start the workflow. `init` opens GitHub's form with the right settings and, if the `vercel` CLI is linked, adds the token to your production env.

## How it works

```
prod error -> instrumentation.ts -> repository_dispatch -> GitHub Actions

triage            investigate                 publish
one issue per     agent reads the code, git   PR if the fix passed the gate,
error group       history and deploys, then   otherwise a diagnosis on the
                  writes a test and a fix     issue. Then Slack.
```

1. **Catch.** Next.js calls `onRequestError` on every server error. nightshift redacts it, groups it, and sends one `repository_dispatch`. Nothing else runs in your app.
2. **Triage.** One GitHub issue per error group. A closed issue that fires again is a regression.
3. **Investigate.** One agent with five tools (bash, read_file, write_file, logs, finish). It writes a failing test, then a fix.
4. **Publish.** A PR if the fix passed the gate, otherwise a diagnosis on the issue. Then a Slack message.

## The gate

A fix only becomes a PR if:

1. it adds a test and changes source code
2. it doesn't hide the error (empty `catch`, `@ts-ignore`, `eslint-disable`, ...)
3. it doesn't touch CI or config files
4. the new test fails without the fix
5. the whole suite passes with the fix
6. the agent's confidence is at least 0.6

Otherwise nightshift posts a diagnosis on the issue: root cause, culprit commit, evidence and the unverified patch.

## Not a code bug

Before the agent starts, nightshift collects hints that the cause is outside the code:

- the error's `code`, `status`, `type` and `cause` chain (a Stripe 401, `ECONNREFUSED`, a Postgres `53300`, a 429)
- with `VERCEL_TOKEN`: env vars changed around the deploy, env vars the code reads that production doesn't have, deploys, and runtime logs. Only key names and timestamps are read, never values.

If one of these explains the error, the verdict is `not_code`. The Slack message names the service or setting, and no PR is opened.

## Other details

- **Source maps.** Production traces point into minified chunks. The investigate job rebuilds the live commit with source maps and maps the frames back to your files. `NIGHTSHIFT_SOURCEMAPS=0` turns this off.
- **Revert first.** If the culprit commit shipped in the live deploy and `git revert` applies cleanly, the Slack message suggests reverting it first.
- **Playbooks.** Markdown files in `.nightshift/playbooks/` are added to the agent's prompt, e.g. "never edit `db/migrations`".

## Use your Claude plan

```bash
claude setup-token            # prints a token for your Pro or Max plan
npx nightshift-oncall init    # paste it when asked for a key
```

Or save it as the repo secret `CLAUDE_CODE_OAUTH_TOKEN`. The investigation then runs in the Claude Code CLI instead of nightshift's own loop, and uses your plan's limits instead of API billing. The prompt and the gate are the same. Claude Code gets only file and shell tools, and `git push` is blocked.

Use a token from a Pro or Max account. A token from an Anthropic Console login is billed as API usage.

## Security

The error message can contain attacker-controlled text, and the agent runs code. So:

- The workflow has three jobs with different permissions. The agent's job can read the repo and holds only the model key. The job that pushes never runs your code; it applies the patch and opens the PR.
- The agent's shell has no GitHub credentials, and `git push` is refused.
- The dispatch payload is validated before anything reaches a shell or a branch name.
- Patches that touch CI or config files are rejected.
- nightshift never merges.

What leaves your app: the error name, message and stack, the route, method and path, the commit sha and a timestamp. Emails, card numbers, JWTs, API keys, bearer tokens, database URLs and long random strings are stripped first. Each error group is sent at most once per 30 minutes.

Known limit: the agent's job has network access and holds the model key, so a successful prompt injection could leak the key. Use a key with a spend limit.

## Configuration

To set it up without `init`:

**1. Hook** (`instrumentation.ts`, next to `app/` or in `src/`):

```ts
import { nightshift } from "nightshift-oncall/next";
export const onRequestError = nightshift();
```

`NIGHTSHIFT_DRY_RUN=1 next start` logs the event instead of sending it.

**2. Hosting env** (e.g. Vercel project settings):

| variable | value |
| --- | --- |
| `NIGHTSHIFT_GITHUB_TOKEN` | fine-grained token, this repo only, *Contents: read and write*. Only used to send `repository_dispatch` |
| `NIGHTSHIFT_REPO` | `owner/repo`. Detected on Vercel |

**3. GitHub repo settings:**

| where | name | |
| --- | --- | --- |
| secret | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `AI_GATEWAY_API_KEY` | your model key |
| secret | `CLAUDE_CODE_OAUTH_TOKEN` | or [your Claude plan](#use-your-claude-plan) |
| variable | `NIGHTSHIFT_MODEL` | `anthropic:claude-sonnet-5-5` (default), `openai:gpt-5.1`, `gateway:<provider>/<model>`, `claude-code[:<model>]` |
| secret | `NIGHTSHIFT_SLACK_WEBHOOK` | optional |
| secret + variables | `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` | optional: env var changes, deploys, logs |
| secret | `NIGHTSHIFT_PR_TOKEN` | optional. PRs opened with `GITHUB_TOKEN` don't trigger your CI |
| variable | `NIGHTSHIFT_TEST_CMD` | optional, overrides the detected test command |
| Actions → General | *Allow GitHub Actions to create and approve pull requests* | on, unless you use `NIGHTSHIFT_PR_TOKEN` |

## Commands

```
nightshift init [--yes] [--app DIR]           set up this repo
nightshift run --event FILE [--dry-run]       run everything locally
nightshift triage | investigate | publish     the three workflow jobs
nightshift slack --in DIR [--post]            preview the Slack message for a saved run
nightshift bench capture | run | report       the incident benchmark (examples/shop/bench)
```

Without `GITHUB_TOKEN` and `GITHUB_REPOSITORY`, `nightshift run` is a dry run: it investigates the current checkout and prints the report.

## Try it locally

```bash
pnpm install && pnpm build
examples/shop/scripts/make-demo-repo.sh /tmp/demo
cd /tmp/demo
ANTHROPIC_API_KEY=... node <this repo>/packages/nightshift/dist/cli.js run \
  --event <this repo>/examples/shop/scripts/demo-event.json --dry-run
```

The example shop crashes on `/checkout?coupon=SAVE10`. The crash is in `formatPrice`; the cause is a data commit two deploys back.

## Changing it

The workflow file is yours after `init`; edit it like any other workflow. The agent is about 800 lines in [`packages/nightshift/src/agent/`](packages/nightshift/src/agent) if you want to change the loop or add tools. The gate is in [`gate.ts`](packages/nightshift/src/gate.ts).

## Status

Early. Next.js only, server errors only. If it gets something wrong on your app, please open an issue.

## License

MIT
