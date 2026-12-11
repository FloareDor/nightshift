import { expect, it } from "vitest";
import { addedLabel, findProduct } from "../lib/products";
it("the winter poster shows when it was added", () => {
  expect(addedLabel(findProduct("winter-poster")!)).toBe("2026-11-28");
  expect(addedLabel(findProduct("mug")!)).toBe("2026-10-02");
});
