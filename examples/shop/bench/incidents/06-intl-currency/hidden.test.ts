import { expect, it } from "vitest";
import ProductPage from "../app/products/[id]/page";
it("the product page renders its price", async () => {
  const el = await ProductPage({ params: Promise.resolve({ id: "lamp" }) } as never);
  expect(JSON.stringify(el)).toMatch(/\$39(\.00)?/);
});
