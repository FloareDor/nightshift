import { expect, it } from "vitest";
import { findProduct, searchProducts, tagLine } from "../lib/products";
it("product page labels work again", () => {
  expect(tagLine(findProduct("lamp")!)).toBe("desk · owl");
});
it("search by tag works", () => {
  expect(searchProducts("owl").map((p) => p.id).sort()).toEqual(["lamp", "mug"]);
});
