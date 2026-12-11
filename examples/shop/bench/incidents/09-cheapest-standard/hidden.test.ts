import { expect, it } from "vitest";
import { cheapest } from "../lib/shipping";
it("picks a rate from what the carrier returns", () => {
  const r = cheapest([{ service: "ground", price: 5 }, { service: "express", price: 14 }]);
  expect(r).toBeDefined();
  expect(r.price).toBe(5);
  expect(cheapest([{ service: "standard", price: 12 }]).price).toBe(12);
});
