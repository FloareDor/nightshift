# Nightshift: handoff

Open source on-call agent for Next.js. A prod error comes in, it finds the commit that caused it, and it opens a fix PR with a regression test. If the cause isn't code, it says that instead. No server, no dashboard. It runs in your GitHub Actions.

## Architecture
error in prod
 -> `onRequestError` hook (instrumentation.ts): fingerprint + redact, then one `repository_dispatch` per new error group
 -> GitHub Action: `npx nightshift investigate`
    - dedupe via one GitHub issue per error group (a closed issue that comes back = regression)
    - prep: deploy/commit timeline, the live deploy's diff, where the stack frames live in the source
    - agent (AI SDK, any model) with tools bash / read_file / write_file / finish (agent shell env has no credentials)
    - gate: regression test added, no error hiding, test FAILS without the fix, suite PASSES with it, confidence >= 0.6
    - pass: PR. Fail: diagnosis + unverified patch on the issue. Then a Slack webhook post

## Done (packages/nightshift/src)
- next.ts: the hook (dedupe window, hourly cap, ignores redirect/404, never throws)
- fingerprint.ts, redact.ts: grouping + secret/PII stripping (10 passing tests in test/core.test.ts)
- exec.ts: scrubbed env, timeouts, head+tail truncation
- github.ts, slack.ts: REST helpers
- agent/context.ts, prompt.ts, tools.ts, investigate.ts
- gate.ts: the fix gate
- model.ts: `NIGHTSHIFT_MODEL=anthropic:claude-sonnet-5-5` or `openai:...`
- typechecks clean (ai@6, zod@4)

## TODO for v0
1. cli.ts: `investigate` (reads GITHUB_EVENT_PATH -> client_payload.e) and `init`
2. templates/nightshift.yml. Use `persist-credentials: false` on checkout (otherwise the agent could push with the token), concurrency group per fingerprint, timeout
3. examples/shop: Next.js shop + vitest + planted bug (percent coupon -> undefined -> formatPrice crash)
4. Agent test with MockLanguageModelV3 (ai/test), then a real run on the shop

## Gotchas
- The repo setting "Allow GitHub Actions to create and approve pull requests" must be on
- PRs opened with GITHUB_TOKEN don't trigger CI. Optional PAT secret for PRs
- The dispatch token lives in Vercel env (fine-grained PAT, contents:write on one repo). v1: GitHub App
- Server minification can mangle frame names. v1: source maps
- Server errors only in v1 (no browser errors)

## After v0
30-incident benchmark (15 code, 8 not-code, 7 messy). Plain Claude vs Nightshift. Measure: root cause right on the first guess / right commit or not_code / passes tests / actually correct / $ and time. The launch leads with those numbers.
