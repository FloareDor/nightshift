import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getOrder } from "../../../lib/db";
import { greeting, preferredLanguage } from "../../../lib/locale";
import { formatPrice } from "../../../lib/money";

export const dynamic = "force-dynamic";

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const order = await getOrder(id);
  if (!order) notFound();
  const lang = preferredLanguage((await headers()).get("accept-language"));
  return (
    <main>
      <h1>{greeting(lang)}</h1>
      <p>Order {order.id}: {formatPrice(order.total)}</p>
      <ul>
        {order.items.map((i) => (
          <li key={i.id}>
            {i.qty} × {i.id}
          </li>
        ))}
      </ul>
    </main>
  );
}
