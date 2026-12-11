import { expect, it } from "vitest";
import { findProduct, searchProducts, tagLine } from "../lib/products";
it("the beanie page and search work", () => {
  expect(() => tagLine(findProduct("beanie")!)).not.toThrow();
  expect(searchProducts("beanie").map((p) => p.id)).toEqual(["beanie"]);
  expect(searchProducts("owl").map((p) => p.id)).toContain("mug");
});
