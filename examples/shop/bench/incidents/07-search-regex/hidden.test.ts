import { expect, it } from "vitest";
import { searchProducts } from "../lib/products";
it("odd characters in a search don't crash", () => {
  expect(() => searchProducts("lamp (desk")).not.toThrow();
  expect(() => searchProducts("c++")).not.toThrow();
});
it("search still finds things", () => {
  expect(searchProducts("owl").map((p) => p.id).sort()).toEqual(["lamp", "mug"]);
  expect(searchProducts("lamp").map((p) => p.id)).toEqual(["lamp"]);
});
