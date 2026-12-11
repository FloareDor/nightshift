import { insertOrder } from "../../../lib/db";
import { cart, discount, findCoupon, subtotal } from "../../../lib/pricing";
import { createPaymentIntent } from "../../../lib/stripe";

interface OrderRequest {
  email: string;
  items: Record<string, number>;
  coupon?: string;
}

export async function POST(req: Request) {
  const body = (await req.json()) as OrderRequest;
  if (!body?.email || !body.items) return Response.json({ error: "email and items are required" }, { status: 400 });
  const items = cart(body.items);
  if (!items.length) return Response.json({ error: "cart is empty" }, { status: 400 });
  const sub = subtotal(items);
  const total = sub - discount(sub, findCoupon(body.coupon));
  const intent = await createPaymentIntent(Math.round(total * 100));
  const order = await insertOrder({ email: body.email, total, items: items.map((i) => ({ id: i.id, qty: i.qty })) });
  return Response.json({ orderId: order.id, clientSecret: intent.client_secret, total });
}
