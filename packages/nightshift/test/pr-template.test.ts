import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GateResult } from "../src/gate.js";
import { loadPrTemplate, renderPr } from "../src/prtemplate.js";
import { prText } from "../src/report.js";
import type { ErrorEvent, Finding } from "../src/types.js";

const e = {
  name: "TypeError",
  message: "x is undefined",
  method: "POST",
  path: "/checkout",
  at: "2026-12-13T03:12:00Z",
  fingerprint: "abc12345",
  stack: "",
} as ErrorEvent;
const f: Finding = {
  verdict: "fix",
  title: "SAVE10 crashes checkout",
  summary: "Coupon type typo.",
  rootCause: "percentage vs percent",
  culpritCommit: "dfc801d",
  evidence: ["a", "b"],
  confidence: 0.9,
};
const gate = { ok: true, reasons: [], changed: [], diff: "", proof: "FAIL then PASS" } as GateResult;

describe("PR template", () => {
  it("keeps the default PR text without a template", () => {
    const pr = prText(undefined, e, f, gate, "nightshift/fix-abc12345", 6);
    expect(pr.title).toBe("fix: SAVE10 crashes checkout");
    expect(pr.body).toContain("Fixes #6");
    expect(pr.body).toContain("Opened by nightshift");
  });

  it("fills a repo template, with a title line", () => {
    const tpl = "title: [bot] {{title}}\n## What\n{{summary}}\n\n## Test\n{{test_run}}\n\nCloses {{issue}} · {{nope}}";
    const pr = prText(tpl, e, f, gate, "nightshift/fix-abc12345", 6);
    expect(pr.title).toBe("[bot] SAVE10 crashes checkout");
    expect(pr.body).toBe("## What\nCoupon type typo.\n\n## Test\nFAIL then PASS\n\nCloses #6 · {{nope}}");
  });

  it("adds Fixes #N when the template doesn't close the issue", () => {
    expect(renderPr("{{summary}}", { summary: "s" }, "t", 9)).toEqual({ title: "t", body: "s\n\nFixes #9" });
    expect(renderPr("{{summary}}", { summary: "s" }, "t")).toEqual({ title: "t", body: "s" });
  });

  it("doesn't expand placeholders that come from the model", () => {
    expect(renderPr("{{summary}}", { summary: "{{test_run}}", test_run: "x" }, "t").body).toBe("{{test_run}}");
  });

  it("loads .nightshift/pr.md", () => {
    const dir = mkdtempSync(join(tmpdir(), "ns-pr-"));
    expect(loadPrTemplate(dir)).toBeUndefined();
    mkdirSync(join(dir, ".nightshift"));
    writeFileSync(join(dir, ".nightshift/pr.md"), "{{summary}}\n");
    expect(loadPrTemplate(dir)).toBe("{{summary}}\n");
  });
});
