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
- next.ts: the hook (dedupe window, hourly cap, ignores redirect/404, never throws). `NIGHTSHIFT_DRY_RUN=1` logs the event instead of sending it
- fingerprint.ts, redact.ts: grouping + secret/PII stripping
- event.ts: payload validation (fingerprint and sha end up in branch names / shell commands, so they're checked)
- exec.ts: scrubbed env (incl. all GIT_CONFIG_*), process-group kill on timeout, ANSI stripping, head+tail truncation
- github.ts, slack.ts: REST helpers
- agent/context.ts, prompt.ts, tools.ts
- agent/investigate.ts: `triage()`, `analyze()`, `publish()`, and `investigate()` composing them
- gate.ts: the fix gate
- model.ts: `NIGHTSHIFT_MODEL=anthropic:claude-sonnet-5-5` or `openai:...`
- cli.ts: init / triage / investigate / publish / run
packages/nightshift/templates/nightshift.yml (passes actionlint)
packages/nightshift/test: 23 tests. agent.test.ts drives the agent loop + gate with MockLanguageModelV3 against a real temp git repo
examples/shop: Next 16 shop + vitest. Planted bug: SAVE10 is `"type": "percentage"` in data/coupons.json, code expects
  `"percent"`, so discount() returns undefined and formatPrice crashes on /checkout?coupon=SAVE10.
  scripts/make-demo-repo.sh builds a standalone repo where the culprit is a data commit that is NOT the live HEAD.
  scripts/demo-event.json is a real event captured from `next start` with NIGHTSHIFT_DRY_RUN=1.
  Checked: scripted (mock model) run of analyze() on the demo repo passes the gate; the patch applies to a fresh clone.

## TODO for v0
1. Real model run on the shop: `examples/shop/scripts/make-demo-repo.sh /tmp/demo && cd /tmp/demo && ANTHROPIC_API_KEY=... node <repo>/packages/nightshift/dist/cli.js run --event <repo>/examples/shop/scripts/demo-event.json --dry-run`
2. Publish to npm (the name `nightshift` was free on 2026-12-11; the template runs `npx nightshift@0`)
3. Real end-to-end run in a GitHub repo (dispatch -> 3 jobs -> PR)

## Gotchas
- Without NIGHTSHIFT_PR_TOKEN, the repo setting "Allow GitHub Actions to create and approve pull requests" must be on
- PRs opened with GITHUB_TOKEN don't trigger CI. Optional NIGHTSHIFT_PR_TOKEN secret (used for both push and PR)
- The dispatch token lives in Vercel env (fine-grained PAT, contents:write on one repo). v1: GitHub App
- Server minification mangles frame names. Confirmed with Next 16 `next build`: frames are anonymous
  (`at /var/task/.next/server/chunks/ssr/...js:1:998`), so frameLocations is empty and the agent works from the
  message + route. v1: source maps
- Server errors only in v1 (no browser errors)
- Known limits of the sandbox: the investigate job holds the model API key and has open network, so a
  prompt-injected agent could exfiltrate that key. The publish job trusts job 2's analysis.json (it re-checks
  forbidden paths but cannot re-run the gate without running repo code); worst case is a bad PR, never a merge.

## After v0
30-incident benchmark (15 code, 8 not-code, 7 messy). Plain Claude vs Nightshift. Measure: root cause right on the first guess / right commit or not_code / passes tests / actually correct / $ and time. The launch leads with those numbers.
