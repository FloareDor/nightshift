/** Receipts and contact-form mail through Resend's HTTP API. */
import { requestJson } from "./http";

export async function sendEmail(to: string, subject: string, text: string): Promise<{ id: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY is not set");
  const base = process.env.MAIL_API_URL ?? "https://api.resend.com";
  const { status, body } = await requestJson<{ id: string; message?: string }>(`${base}/emails`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from: process.env.MAIL_FROM ?? "shop@example.com", to, subject, text }),
  });
  if (status >= 400) throw new Error(`Resend error ${status}: ${body?.message ?? "unknown"}`);
  return body;
}
