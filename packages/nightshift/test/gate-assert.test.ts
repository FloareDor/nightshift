import { describe, expect, it } from "vitest";
import { addedTestLines, checksAValue } from "../src/gate.js";

describe("checksAValue", () => {
  it.each([
    "expect(off).toBe(9);",
    "expect(total).toBeCloseTo(45.5);",
    "expect(res.items).toHaveLength(2);",
    "expect(() => parse('x')).toThrow(/invalid/);",
    `assert.equal(formatPrice(45), "$45.00");`,
    "assert.strict.deepEqual(a, b);",
  ])("accepts %s", (code) => expect(checksAValue(code)).toBe(true));

  it.each([
    "expect(result).toBeTruthy();",
    "expect(page).toBeDefined();",
    "expect(() => render()).not.toThrow();",
    "expect(off).not.toBe(undefined);",
    "expect(html).toMatchSnapshot();",
    "expect(() => render()).toThrow();",
    "assert.ok(page);",
  ])("rejects %s", (code) => expect(checksAValue(code)).toBe(false));

  it("only looks at lines added to test files", () => {
    const diff = [
      "--- a/lib/pricing.ts",
      "+++ b/lib/pricing.ts",
      "+  expect(x).toBe(1); // not a test file",
      "--- /dev/null",
      "+++ b/tests/checkout.test.ts",
      "+  expect(result).toBeTruthy();",
      " expect(old).toBe(2);",
    ].join("\n");
    expect(addedTestLines(diff)).toBe("  expect(result).toBeTruthy();");
    expect(checksAValue(addedTestLines(diff))).toBe(false);
  });
});
