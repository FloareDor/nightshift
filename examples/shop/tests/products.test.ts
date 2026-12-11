import { describe, expect, it } from "vitest";
import { findProduct, inStock, paginate, searchProducts, tagLine } from "../lib/products";

describe("products", () => {
  it("finds by id", () => {
    expect(findProduct("mug")?.name).toBe("Night owl mug");
    expect(findProduct("nope")).toBeUndefined();
  });
  it("searches names and tags", () => {
    expect(searchProducts("owl").map((p) => p.id)).toEqual(["mug", "lamp"]);
    expect(searchProducts("").length).toBeGreaterThan(4);
  });
  it("paginates", () => {
    const all = searchProducts(undefined);
    expect(paginate(all, 1).items).toHaveLength(4);
    expect(paginate(all, 2).items.length).toBe(all.length - 4);
  });
  it("labels", () => {
    expect(tagLine(findProduct("lamp")!)).toBe("desk · owl");
    expect(inStock(findProduct("socks")!)).toBe(false);
  });
});
