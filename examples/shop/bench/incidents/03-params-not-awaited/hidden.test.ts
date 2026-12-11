import { expect, it } from "vitest";
import ProductPage from "../app/products/[id]/page";
it("renders a product from a mixed-case url", async () => {
  const el = await ProductPage({ params: Promise.resolve({ id: "Lamp" }) } as never);
  expect(JSON.stringify(el)).toContain("3am desk lamp");
});
