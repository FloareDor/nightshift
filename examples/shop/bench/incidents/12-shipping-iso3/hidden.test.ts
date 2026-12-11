import { expect, it } from "vitest";
import { fallbackRates, shippingCost } from "../lib/shipping";
it("fallback rates exist for the countries we ship to", () => {
  expect(fallbackRates("US")[0].price).toBe(5);
  expect(fallbackRates("CA")[0].price).toBe(9);
  expect(shippingCost(20, "US", fallbackRates("US")[0])).toBe(5);
});
