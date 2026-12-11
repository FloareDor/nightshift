import { afterEach, expect, it, vi } from "vitest";
import { getOrder } from "../lib/db";
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it("returns the order with its items", async () => {
  vi.stubEnv("DATABASE_URL", "https://db.test");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ rows: [{ id: "o1", email: "a@b.c", total: 36, items: [{ id: "mug", qty: 2 }], created_at: "x" }] }))));
  const o = await getOrder("o1");
  expect(o?.items).toEqual([{ id: "mug", qty: 2 }]);
});
