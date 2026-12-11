import { afterEach, describe, expect, it, vi } from "vitest";
import { cheapest, fallbackRates, getRates, shippingCost } from "../lib/shipping";
import { createPaymentIntent, StripeAuthenticationError } from "../lib/stripe";
import { insertOrder } from "../lib/db";

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async (_url: string | URL, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("shipping", () => {
  it("uses the carrier API when configured", async () => {
    vi.stubEnv("SHIPPING_API_URL", "https://rates.test");
    const f = mockFetch(200, { rates: [{ service: "express", price: 15 }, { service: "standard", price: 6 }] });
    expect(cheapest(await getRates("CA"))).toEqual({ service: "standard", price: 6 });
    expect(String(f.mock.calls[0][0])).toBe("https://rates.test/v1/rates?country=CA");
  });
  it("falls back to the local table", async () => {
    expect(await getRates("GB")).toEqual([{ service: "standard", price: 12 }]);
    expect(fallbackRates("ZZ")).toEqual([{ service: "standard", price: 5 }]);
  });
  it("ships free in the US over the threshold", () => {
    expect(shippingCost(80, "US", { service: "standard", price: 5 })).toBe(0);
    expect(shippingCost(80, "CA", { service: "standard", price: 9 })).toBe(9);
  });
});

describe("stripe", () => {
  it("creates a payment intent", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    vi.stubEnv("STRIPE_API_BASE", "https://stripe.test");
    mockFetch(200, { id: "pi_1", amount: 900, status: "requires_payment_method", client_secret: "cs" });
    expect((await createPaymentIntent(900)).id).toBe("pi_1");
  });
  it("maps 401 to StripeAuthenticationError", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    mockFetch(401, { error: { message: "Invalid API Key provided" } });
    await expect(createPaymentIntent(900)).rejects.toBeInstanceOf(StripeAuthenticationError);
  });
});

describe("db", () => {
  it("inserts an order", async () => {
    vi.stubEnv("DATABASE_URL", "https://db.test");
    mockFetch(200, { rows: [{ id: "o1", email: "a@b.c", total: 9, items: [], created_at: "now" }] });
    expect((await insertOrder({ email: "a@b.c", total: 9, items: [] })).id).toBe("o1");
  });
});
