/** Shipping rates from the carrier API, with a local table when the API has no rate for a country. */
import shipping from "../data/shipping.json";
import { requestJson } from "./http";

export interface Rate {
  service: string;
  price: number;
}

export class ShippingApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = "ShippingApiError";
  }
}

export async function getRates(country: string): Promise<Rate[]> {
  const base = process.env.SHIPPING_API_URL;
  if (!base) return fallbackRates(country);
  const { status, body } = await requestJson<{ rates?: Rate[] }>(`${base}/v1/rates?country=${encodeURIComponent(country)}`, {
    headers: { accept: "application/json" },
  });
  if (status !== 200) throw new ShippingApiError(`Shipping API error ${status}`, status);
  return body.rates?.length ? body.rates : fallbackRates(country);
}

export function fallbackRates(country: string): Rate[] {
  const table = shipping.fallback as Record<string, number>;
  const price = table[country] ?? table.US;
  return [{ service: "standard", price }];
}

export function cheapest(rates: Rate[]): Rate {
  return [...rates].sort((a, b) => a.price - b.price)[0];
}

export function freeShippingThreshold(): number {
  const raw = process.env.FREE_SHIPPING_THRESHOLD ?? "75";
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid FREE_SHIPPING_THRESHOLD: ${JSON.stringify(raw)}`);
  return n;
}

export function shippingCost(subtotal: number, country: string, rate: Rate): number {
  if (shipping.freeShippingCountries.includes(country) && subtotal >= freeShippingThreshold()) return 0;
  return rate.price;
}
