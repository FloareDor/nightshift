import { expect, it } from "vitest";
import { discount, findCoupon } from "../lib/pricing";

it("SAVE10 takes 10% off", () => {
  expect(discount(90, findCoupon("SAVE10"))).toBe(9);
  expect(discount(18, findCoupon("save10"))).toBeCloseTo(1.8);
});
it("fixed coupons still work", () => {
  expect(discount(90, findCoupon("FIVEOFF"))).toBe(5);
  expect(discount(3, findCoupon("WELCOME"))).toBe(3);
});
