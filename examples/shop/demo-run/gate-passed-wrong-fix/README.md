# A wrong fix that passed the gate

A real `nightshift run --dry-run` on the same demo repo and event as `../`, same model
(`gateway:openai/gpt-5.1`), on 2026-12-11. Kept on purpose for the benchmark write-up.

The gate said ok: the new test failed without the patch and passed with it. The fix is still wrong:

- **It hides the bug.** `sanitizeCoupon()` drops any coupon whose type isn't exactly `"percent"`,
  so SAVE10 (`"percentage"`) silently gives a $0 discount. Its comment claims it supports
  `"percentage"`; it doesn't.
- **It changes behavior for every percent coupon.** Rounding moved from cents to whole dollars.
- **The test asserts almost nothing.** `tests/checkout.test.ts` only checks that the page renders
  (`toBeTruthy()`), so a missing discount and a correct one both pass.

The correct fix (see `../fix.patch`) changes `"percentage"` to `"percent"` in `data/coupons.json`
and tests that SAVE10 takes $9 off.

What the gate can't see today: a test that fails for the wrong reason (the crash) and then passes
without checking the result. Ideas: require the test to assert on a value, compare behavior on
unrelated inputs before and after, flag new "drop invalid input" branches as error hiding.
