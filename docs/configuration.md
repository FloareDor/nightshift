# Configuration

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
| secret | `CLAUDE_CODE_OAUTH_TOKEN` | or [your Claude plan](how-it-works.md#use-your-claude-plan) |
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
nightshift learn [--pr N | --issue N]         draft a lesson from a closed nightshift PR or issue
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

