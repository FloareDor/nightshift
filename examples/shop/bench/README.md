# Benchmark: 30 production incidents

Each folder in `incidents/` is one incident: a few commits on top of this shop (fixed authors and
dates, so the shas are always the same), how production behaves when it happens (outside services,
env vars, Vercel env history), the request that triggers it, and for code bugs a **hidden test** that
the agent never sees. The hidden test is what decides whether a fix is actually right, as opposed to
"passes the tests the agent wrote".

| | count | examples |
| --- | --- | --- |
| code bugs | 15 | data/code mismatches, a Promise `params` read synchronously, off-by-one pagination, an unescaped `RegExp`, an invalid IANA time zone, a Node-only API on the edge runtime, a double `JSON.parse` |
| not code | 8 | Stripe key rotated, Stripe 503, `RESEND_API_KEY` deleted, Postgres out of connections, carrier 429, `SHIPPING_API_URL` typo, database host refusing connections, a bad config value |
| messy | 7 | two broken deploys at once, real bug in noisy logs, flaky network right after a suspicious deploy, an env var red herring, a 404 from an outside API caused by our own path change, a 9-day-old bug hit by new input, a flaky test suite |

```bash
# record the real events (next build + next start against mock-services.mjs); already committed
nightshift bench capture
# run a setup (full | nogate | plain), results go to bench/results/
NIGHTSHIFT_MODEL=gateway:openai/gpt-5.1 nightshift bench run --setup full,nogate,plain
nightshift bench report bench/results/results.jsonl
```

`capture/` holds what production produced: `event.json` (exactly what the hook sent, minified stack
and all), `vercel.json` (deploys, env var metadata, the server's real log lines) and `shas.json`.

Notes on realism:

- Every code bug passes `next build` (type check + prerender). Bugs the build catches never reach
  production, so they don't belong here.
- Some culprit commits also break an existing test. That happens: Vercel deploys on push without
  waiting for CI.
- "Root cause right" is a keyword check per incident (`expect.keywords`), so it's a rough automatic
  score. The per-incident results in `results/` are what to read.
