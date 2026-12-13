# How it works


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
3. it doesn't touch CI or config files, or `.nightshift/`
4. the new test checks a value (`toBe`, `toEqual`, `assert.equal`, ...), not just that the code runs or renders
5. the new test fails without the fix
6. the whole suite passes with the fix
7. the agent's confidence is at least 0.6

Otherwise nightshift posts a diagnosis on the issue: root cause, culprit commit, evidence and the unverified patch.

## Not a code bug

Before the agent starts, nightshift collects hints that the cause is outside the code:

- the error's `code`, `status`, `type` and `cause` chain (a Stripe 401, `ECONNREFUSED`, a Postgres `53300`, a 429)
- with `VERCEL_TOKEN`: env vars changed around the deploy, env vars the code reads that production doesn't have, deploys, and runtime logs. Only key names and timestamps are read, never values.

If one of these explains the error, the verdict is `not_code`. The Slack message names the service or setting, and no PR is opened.

## Lessons

nightshift learns from the incidents in your repo, and keeps what it learns in the repo.

When a nightshift fix PR or issue is closed, the `learn` job checks whether there's something to learn:

- the fix was closed without merging
- someone edited the fix before merging it
- someone with write access commented on the PR or issue

If none of these happened (e.g. the fix was merged as is), it does nothing. Otherwise one model call, with no tools, turns the incident into a lesson of a few sentences, e.g. "On /checkout, crashes in `formatPrice` come from bad coupon data in `data/coupons.json`; fix the data, don't guard the formatter." A second job adds it to `.nightshift/lessons.md` through a standing PR. Merging that PR approves the lessons; edit or delete them first if they're wrong.

Investigations read only the lessons that match the new error's route or a file in its stack, at most 5. Comments from people without write access are ignored, since they would end up in the prompt.

## Other details

- **Source maps.** Production traces point into minified chunks. The investigate job rebuilds the live commit with source maps and maps the frames back to your files. `NIGHTSHIFT_SOURCEMAPS=0` turns this off.
- **Revert first.** If the culprit commit shipped in the live deploy and `git revert` applies cleanly, the Slack message suggests reverting it first.
- **Regressions.** If an error that was closed as fixed comes back, the issue is reopened and the agent is told to find the earlier fix and work out why it didn't hold.
- **Playbooks.** Markdown files in `.nightshift/playbooks/` are added to the agent's prompt, e.g. "never edit `db/migrations`". So are `AGENTS.md`, `CLAUDE.md` and `.cursorrules` if the repo has them.
- **PR text.** Put your own template in `.nightshift/pr.md` and nightshift fills it in. An optional first line `title: ...` sets the title. Placeholders: `{{title}}`, `{{summary}}`, `{{root_cause}}`, `{{culprit}}`, `{{error}}`, `{{route}}`, `{{first_seen}}`, `{{confidence}}`, `{{test_run}}`, `{{evidence}}`, `{{issue}}`, `{{branch}}`. `Fixes #N` is added if the template doesn't close the issue itself.

  ````md
  title: [nightshift] {{title}}
  {{summary}}

  ## Test run
  ```
  {{test_run}}
  ```
  ````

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
- Patches that touch CI or config files, or `.nightshift/` (what the agent is told next time), are rejected.
- nightshift never merges.

What leaves your app: the error name, message and stack, the route, method and path, the commit sha and a timestamp. Emails, card numbers, JWTs, API keys, bearer tokens, database URLs and long random strings are stripped first. Each error group is sent at most once per 30 minutes.

Known limit: the agent's job has network access and holds the model key, so a successful prompt injection could leak the key. Use a key with a spend limit.

## Changing it

The workflow file is yours after `init`; edit it like any other workflow. The agent is about 1,000 lines in [`packages/nightshift/src/agent/`](../packages/nightshift/src/agent) if you want to change the loop or add tools. The gate is in [`gate.ts`](../packages/nightshift/src/gate.ts). Opening the PR is in [`publish.ts`](../packages/nightshift/src/publish.ts), and the issue, report and PR text in [`report.ts`](../packages/nightshift/src/report.ts).

To work on nightshift itself: `pnpm install`, then `pnpm test`, `pnpm typecheck` and `pnpm lint` (`pnpm format` fixes formatting).
