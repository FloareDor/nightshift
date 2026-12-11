import { expect, it } from "vitest";
import { orderDate } from "../lib/dates";
it("formats an order date in store time", () => {
  const s = orderDate("2026-12-10T18:00:00Z");
  expect(s).toContain("Dec");
  expect(s).toContain("2026");
  expect(s).toContain("10:00");
});
