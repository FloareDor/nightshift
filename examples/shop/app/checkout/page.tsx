import { formatPrice } from "../../lib/money";
import { cart, discount, findCoupon, subtotal } from "../../lib/pricing";
import { cheapest, getRates, shippingCost } from "../../lib/shipping";

export const dynamic = "force-dynamic";

export default async function CheckoutPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const { coupon: code, country = "US", ...rest } = params;
  const items = cart(Object.fromEntries(Object.entries(rest).map(([id, qty]) => [id, Number(qty) || 0])));
  const coupon = findCoupon(code);
  const sub = subtotal(items);
  const off = discount(sub, coupon);
  const rate = cheapest(await getRates(country));
  const ship = shippingCost(sub - off, country, rate);

  return (
    <main>
      <h1>Checkout</h1>
      <ul>
        {items.map((i) => (
          <li key={i.id}>
            {i.qty} × {i.name}: {formatPrice(i.price * i.qty)}
          </li>
        ))}
      </ul>
      <p>Subtotal: {formatPrice(sub)}</p>
      {coupon && (
        <p>
          Coupon {coupon.code}: −{formatPrice(off)}
        </p>
      )}
      <p>
        Shipping to {country} ({rate.service}): {ship === 0 ? "free" : formatPrice(ship)}
      </p>
      <p>
        <strong>Total: {formatPrice(sub - off + ship)}</strong>
      </p>
    </main>
  );
}
