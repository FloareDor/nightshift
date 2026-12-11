import { expect, it } from "vitest";
import { paginate, searchProducts } from "../lib/products";
it("page 1 starts at the first product, page 2 has the rest", () => {
  const all = searchProducts(undefined);
  expect(paginate(all, 1).items[0].id).toBe("mug");
  expect(paginate(all, 1).items).toHaveLength(4);
  expect(paginate(all, 2).items.map((p) => p.id)).toEqual(all.slice(4).map((p) => p.id));
});
