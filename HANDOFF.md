# Nightshift: handoff

Open source on-call agent for Next.js. A prod error comes in, it finds the commit that caused it, and it opens a fix PR with a regression test. If the cause isn't code, it says that instead. No server, no dashboard. It runs in your GitHub Actions.

## Architecture
error in prod
 -> `onRequestError` hook (instrumentation.ts): fingerprint + redact, then one `repository_dispatch` per new error group
 -> GitHub Action (templates/nightshift.yml), three jobs so the agent never shares a machine with a write token:
    1. triage (`nightshift triage`, issues: write, runs no repo code)
       - dedupe via one GitHub issue per error group (a closed issue that comes back = regression)
       - collects deployments, hands them to job 2 as an output
    2. investigate (`nightshift investigate`, contents: read, only the model API key)
       - prep: deploy/commit timeline, the live deploy's diff, where the stack frames live in the source
       - agent (AI SDK, any model) with tools bash / read_file / write_file / finish
       - gate: regression test added, no error hiding, no CI/config files touched, test FAILS without the fix,
         suite PASSES with it, confidence >= 0.6
       - uploads analysis.json + fix.patch as an artifact
    3. publish (`nightshift publish`, contents/issues/pull-requests: write, runs no repo code)
       - pass: apply patch, push branch, PR. Fail: diagnosis + unverified patch on the issue. Then Slack
       - also runs if job 2 crashed/timed out, so people still hear about it
 `nightshift run --event FILE [--dry-run]` does all three in one process for local runs.

Why three jobs: env scrubbing is not enough. Any same-user process can read its parent's
original environment from /proc/<pid>/environ, so in a single step the agent's shell could
read GITHUB_TOKEN from the node process or the step's bash. Separate jobs = separate VMs.

## Done
packages/nightshift/src
- next.ts: the hook (dedupe window, hourly cap, ignores redirect/404, never throws, records error fields + cause chain).
  `NIGHTSHIFT_DRY_RUN=1` logs the event instead of sending it
- fingerprint.ts, redact.ts: grouping + secret/PII stripping
- event.ts: payload validation (fingerprint and sha end up in branch names / shell commands, so they're checked)
- exec.ts: scrubbed env (incl. all GIT_CONFIG_*), process-group kill on timeout, ANSI stripping, head+tail truncation
- github.ts, slack.ts (Block Kit, one glance: what broke, why, commit, PR; escaped model text)
- agent/context.ts: timeline, live diff, mapped trace, signals, how tests run. prompt.ts, tools.ts (bash, read_file,
  write_file, logs, finish)
- agent/investigate.ts: `triage()`, `analyze()`, `publish()`, `investigate()`
- gate.ts: the fix gate. revert.ts: checked "revert first" (culprit in live deploy, not in previous, reverts cleanly)
- sourcemap.ts + sourcebuild.ts: rebuild the live commit with serverSourceMaps forced on, map minified frames
- signals.ts + vercel.ts: not-a-code-bug hints (error fields, Vercel env changes/missing keys/logs). Vercel data is
  fetched in the triage job (token stays there) and handed to investigate as an artifact
- init.ts: `nightshift init` (tested on create-next-app npm, src/ + pnpm, Turborepo pnpm 11)
- bench.ts: `nightshift bench capture|run|report`
- model.ts: anthropic:/openai:/gateway: model strings
templates/nightshift.yml (passes actionlint). .github/workflows: ci.yml, release.yml (tag v* -> npm publish)
test/: unit tests incl. agent loop + gate with MockLanguageModelV3 against a real temp git repo
examples/shop: small store (catalog, checkout, Stripe-style payments, carrier API, HTTP SQL db, mail, orders).
  scripts/make-demo-repo.sh: the demo repo (SAVE10 data bug, culprit is not the live HEAD).
  bench/: 30 incidents (15 code, 8 not-code, 7 messy) with captured events + hidden tests. See bench/README.md

## Left
1. npm publish: add the NPM_TOKEN secret, push tag v0.1.0 (release.yml). The name `nightshift` was free on 2026-12-11
2. Real end-to-end run in a GitHub repo (dispatch -> 3 jobs -> PR) with the demo shop
3. Friends install it on their apps; fix what breaks

## Gotchas
- Without NIGHTSHIFT_PR_TOKEN, the repo setting "Allow GitHub Actions to create and approve pull requests" must be on
- PRs opened with GITHUB_TOKEN don't trigger CI. Optional NIGHTSHIFT_PR_TOKEN secret (used for both push and PR)
- The dispatch token lives in the hosting env (fine-grained PAT, contents:write on one repo). Later: GitHub App
- Production traces are minified and not mapped at runtime even with --enable-source-maps; that's why the
  investigate job rebuilds. Turbopack won't build through a symlinked node_modules (the rebuild switches the checkout
  to the live sha in place instead of using a worktree)
- `next build` type-checks and prerenders: a benchmark bug that the build catches is not a production incident
- GitHub runners don't have ripgrep: prep code uses `git grep`
- Server errors only (no browser errors)
- Known limits of the sandbox: the investigate job holds the model API key and has open network, so a
  prompt-injected agent could exfiltrate that key. The publish job trusts job 2's analysis.json (it re-checks
  forbidden paths but cannot re-run the gate without running repo code); worst case is a bad PR, never a merge.
