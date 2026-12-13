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
3. it doesn't touch CI or config files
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

## Learning from earlier fixes

nightshift keeps no database: GitHub issues and PRs are its memory. Before each investigation, the triage job reads its earlier incidents in the repo. For the ones related to the current error, the agent gets:

- what happened to each fix: merged, merged after someone edited it, closed without merging, or still open
- the files a merged fix changed
- review and issue comments from the repo's owners, members and collaborators (comments from anyone else are ignored, since they go into the prompt)
- whether the current error was fixed before, so the agent looks at why that fix didn't hold

Only related incidents are included: the same error, or another error on the same route (at most 5). For most errors there are none, and the prompt gets nothing extra.

So a review comment like "validate coupons when they're loaded, not at checkout" shapes the next fix. For rules that should always apply, write a playbook (below).

## Other details

- **Source maps.** Production traces point into minified chunks. The investigate job rebuilds the live commit with source maps and maps the frames back to your files. `NIGHTSHIFT_SOURCEMAPS=0` turns this off.
- **Revert first.** If the culprit commit shipped in the live deploy and `git revert` applies cleanly, the Slack message suggests reverting it first.
- **Playbooks.** Markdown files in `.nightshift/playbooks/` are added to the agent's prompt, e.g. "never edit `db/migrations`". So are `AGENTS.md`, `CLAUDE.md` and `.cursorrules` if the repo has them.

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

## Changing it

The workflow file is yours after `init`; edit it like any other workflow. The agent is about 800 lines in [`packages/nightshift/src/agent/`](../packages/nightshift/src/agent) if you want to change the loop or add tools. The gate is in [`gate.ts`](../packages/nightshift/src/gate.ts).
