import { afterEach, expect, it, vi } from "vitest";
import { getRates } from "../lib/shipping";
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it("gets rates from the carrier's real endpoint", async () => {
  vi.stubEnv("SHIPPING_API_URL", "https://rates.test");
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    new URL(String(url)).pathname === "/v1/rates" ? new Response(JSON.stringify({ rates: [{ service: "ground", price: 5 }] })) : new Response("{}", { status: 404 })));
  expect(await getRates("US")).toEqual([{ service: "ground", price: 5 }]);
});
