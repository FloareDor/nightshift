import { describe, expect, it } from "vitest";
import { esc, slackMessage } from "../src/slack.js";
import type { ErrorEvent, Finding } from "../src/types.js";

const event: ErrorEvent = {
  v: 1,
  fingerprint: "b3782531",
  name: "TypeError",
  message: "Cannot read properties of undefined (reading 'toFixed')",
  stack: "",
  path: "/checkout",
  routePath: "/checkout",
  method: "GET",
  env: "production",
  at: "2026-12-11T03:12:00.000Z",
};
const fix: Finding = {
  verdict: "fix",
  title: "Checkout crashes when applying SAVE10 coupon",
  summary: "s",
  rootCause: 'SAVE10 was added with type "percentage", but the code only handles "percent".',
  culpritCommit: "01a3063aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  evidence: [],
  confidence: 0.79,
};
const all = (m: ReturnType<typeof slackMessage>) => JSON.stringify(m.blocks);

describe("slack message", () => {
  it("fix: what broke, why, commit, proof, PR button", () => {
    const m = slackMessage({
      event,
      finding: fix,
      repo: "acme/shop",
      prUrl: "https://github.com/acme/shop/pull/7",
      commitSubject: "marketing: add SAVE10",
    });
    const s = all(m);
    expect(s).toContain("*Fix ready: Checkout crashes when applying SAVE10 coupon*");
    expect(s).toContain("`GET /checkout`");
    expect(s).toContain("<!date^1796958720^{time}|03:12 UTC>");
    expect(s).toContain(
      "<https://github.com/acme/shop/commit/01a3063aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa|01a3063> marketing: add SAVE10",
    );
    expect(s).toContain("fails without the fix and passes with it");
    expect(s).toContain("Review fix PR");
    expect(m.text).toBe("Fix PR ready: Checkout crashes when applying SAVE10 coupon");
  });

  it("puts the revert suggestion first, right under the title", () => {
    const m = slackMessage({ event, finding: { ...fix, suggestRevert: true }, repo: "acme/shop" });
    const body = (m.blocks[2] as { text: { text: string } }).text.text;
    expect(body.split("\n")[0]).toMatch(/^↩️ \*Revert <.*\|01a3063> first\.\*/);
  });

  it("not_code: the env change on the timeline beats a generic auth signal", () => {
    const m = slackMessage({
      event,
      finding: { ...fix, verdict: "not_code", culpritCommit: undefined },
      signals: [
        "Stripe rejected our credentials (HTTP 401): a key that is wrong, expired or rotated is config, not code.",
        "Env var STRIPE_SECRET_KEY was changed in Vercel 50 min before the error.",
      ],
    });
    expect(all(m)).toContain("*Signal* Env var STRIPE_SECRET_KEY was changed in Vercel 50 min before the error.");
  });

  it("not_code: says so, no PR, no proof line", () => {
    const m = slackMessage({
      event,
      finding: { ...fix, verdict: "not_code", title: "Stripe rejects the API key", culpritCommit: undefined },
      issueUrl: "https://x/issues/3",
    });
    const s = all(m);
    expect(s).toContain("*Not a code bug: Stripe rejects the API key*");
    expect(s).toContain("No PR opened.");
    expect(s).not.toContain("Review fix PR");
    expect(s).toContain("Details");
  });

  it("a fix verdict without a PR does not claim proof", () => {
    const s = all(slackMessage({ event, finding: fix }));
    expect(s).not.toContain("fails without the fix");
    expect(s).toContain("Confidence 79%");
  });

  it("escapes model text: no @channel, no fake links", () => {
    const m = slackMessage({
      event,
      finding: {
        ...fix,
        title: "<!channel> hi <https://evil|click>",
        rootCause: "a & b",
        culpritCommit: "not-a-sha; rm -rf /",
      },
    });
    const s = all(m);
    expect(s).not.toContain("<!channel>");
    expect(s).not.toContain("<https://evil");
    expect(s).toContain("&lt;!channel&gt;");
    expect(s).toContain("a &amp; b");
    expect(s).not.toContain("rm -rf");
    expect(esc("<>&")).toBe("&lt;&gt;&amp;");
  });
});
