import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/orders/route";
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
function stub() {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
  vi.stubEnv("STRIPE_API_BASE", "https://stripe.test");
  vi.stubEnv("DATABASE_URL", "https://db.test");
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    String(url).includes("stripe") ? new Response(JSON.stringify({ id: "pi", amount: 3600, status: "x", client_secret: "cs" }))
      : new Response(JSON.stringify({ rows: [{ id: "ord_9", email: "a@b.c", total: 36, items: [], created_at: "x" }] }))));
}
it("accepts the storefront's items object", async () => {
  stub();
  const res = await POST(new Request("http://x/api/orders", { method: "POST", body: JSON.stringify({ email: "a@b.c", items: { mug: 2 } }) }));
  expect(res.status).toBe(200);
  expect((await res.json()).total).toBe(36);
});
