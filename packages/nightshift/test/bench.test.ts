import { describe, expect, it } from "vitest";
import { type BenchResult, cost, keywordsMatch, offsetMs, report } from "../src/bench.js";

describe("bench scoring", () => {
  it("parses offsets", () => {
    expect(offsetMs("-26h")).toBe(-26 * 3_600_000);
    expect(offsetMs("-45m")).toBe(-45 * 60_000);
    expect(offsetMs("+2m")).toBe(120_000);
    expect(() => offsetMs("soon")).toThrow();
  });

  it("checks root-cause keywords: every group needs one hit", () => {
    expect(
      keywordsMatch("SAVE10 has type 'percentage' but code expects 'percent'", [["percentage"], ["percent"]]),
    ).toBe(true);
    expect(keywordsMatch("the coupon is broken", [["percentage"], ["percent"]])).toBe(false);
    expect(keywordsMatch("anything", undefined)).toBe(true);
  });

  it("prices tokens", () => {
    expect(cost("gateway:openai/gpt-5.1", 1_000_000, 100_000)).toBeCloseTo(2.25);
    expect(cost("openai/gpt-5.1", 1_000_000, 0, 1_000_000)).toBeCloseTo(0.125);
    expect(Number.isNaN(cost("mystery-model", 1, 1))).toBe(true);
  });

  it("reports wrong PRs separately from right calls", () => {
    const base = {
      category: "code",
      model: "m",
      expected: "code",
      verdictOk: true,
      culpritOk: true,
      rootCauseOk: true,
      testsPass: true,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0.01,
      durationMs: 1000,
    } as const;
    const rs: BenchResult[] = [
      {
        ...base,
        id: "a",
        setup: "full",
        verdict: "fix",
        prOpened: true,
        hiddenPass: true,
        correctPR: true,
        wrongPR: false,
        correct: true,
      },
      {
        ...base,
        id: "a",
        setup: "nogate",
        verdict: "fix",
        prOpened: true,
        hiddenPass: false,
        correctPR: false,
        wrongPR: true,
        correct: false,
      },
      {
        ...base,
        id: "b",
        setup: "full",
        verdict: "diagnosis",
        prOpened: false,
        hiddenPass: false,
        correctPR: false,
        wrongPR: false,
        correct: false,
      },
      {
        ...base,
        id: "b",
        setup: "nogate",
        verdict: "fix",
        prOpened: true,
        hiddenPass: true,
        correctPR: true,
        wrongPR: false,
        correct: true,
      },
    ];
    const md = report(rs);
    expect(md).toContain("| Wrong PRs opened (all incidents) | 1 | 0 |");
    expect(md).toContain("| a | code | ❌ wrong PR fix, commit ✓ | ✅ fix, commit ✓ |");
    expect(md).toContain("| b | code | ✅ fix, commit ✓ | 🟡 diagnosis, commit ✓ |");
  });
});
