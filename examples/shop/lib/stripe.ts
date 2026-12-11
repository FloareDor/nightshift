/**
 * The bits of Stripe the shop uses, over plain fetch (same error classes and fields as stripe-node).
 * STRIPE_API_BASE exists for tests and local mocks.
 */
import { requestJson } from "./http";

export class StripeError extends Error {
  type = "StripeError";
  constructor(message: string, public statusCode: number, public code?: string) {
    super(message);
    this.name = "StripeError";
  }
}
export class StripeAuthenticationError extends StripeError {
  type = "StripeAuthenticationError";
  constructor(message: string, statusCode: number, code?: string) {
    super(message, statusCode, code);
    this.name = "StripeAuthenticationError";
  }
}
export class StripeRateLimitError extends StripeError {
  type = "StripeRateLimitError";
  constructor(message: string, statusCode: number, code?: string) {
    super(message, statusCode, code);
    this.name = "StripeRateLimitError";
  }
}
export class StripeAPIError extends StripeError {
  type = "StripeAPIError";
  constructor(message: string, statusCode: number, code?: string) {
    super(message, statusCode, code);
    this.name = "StripeAPIError";
  }
}

export interface PaymentIntent {
  id: string;
  amount: number;
  status: string;
  client_secret: string;
}

export async function createPaymentIntent(amountCents: number, currency = "usd"): Promise<PaymentIntent> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  const base = process.env.STRIPE_API_BASE ?? "https://api.stripe.com";
  const { status, body } = await requestJson<{ error?: { message: string; code?: string } } & PaymentIntent>(`${base}/v1/payment_intents`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ amount: String(amountCents), currency }).toString(),
  });
  if (status >= 400) {
    const msg = body?.error?.message ?? `Stripe request failed with ${status}`;
    if (status === 401) throw new StripeAuthenticationError(msg, status, body?.error?.code);
    if (status === 429) throw new StripeRateLimitError(msg, status, body?.error?.code);
    if (status >= 500) throw new StripeAPIError(msg, status, body?.error?.code);
    throw new StripeError(msg, status, body?.error?.code);
  }
  return body;
}
