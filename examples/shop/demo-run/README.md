# A real run

Output of one real `nightshift run --dry-run` on the demo repo from `scripts/make-demo-repo.sh`,
with `NIGHTSHIFT_MODEL=gateway:openai/gpt-5.1` (Vercel AI Gateway, free tier) on 2026-12-11.
Nothing here is edited except temp paths in run.log.

- `run.log`: console output (the waits are the free tier's 5 requests/minute limit)
- `analysis.json`: verdict, gate result with proof, every tool call the agent made (`trace`)
- `fix.patch`: the patch it produced
- `git-log.txt`: the demo repo's history. The culprit it named, `01a3063`, is the SAVE10 commit,
  not the live HEAD.

Result: verdict `fix`, 12 steps, 78k tokens, 4m15s wall time. Gate: the new test fails without the fix,
the suite passes with it.
