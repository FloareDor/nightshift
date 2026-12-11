import { sendEmail } from "../../../lib/mail";

export async function POST(req: Request) {
  const { email, message } = (await req.json()) as { email?: string; message?: string };
  if (!email || !message) return Response.json({ error: "email and message are required" }, { status: 400 });
  await sendEmail(process.env.SUPPORT_EMAIL ?? "support@example.com", `Contact form: ${email}`, message);
  return Response.json({ ok: true });
}
