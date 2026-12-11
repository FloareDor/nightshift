import products from "../data/products.json";
import { formatPrice } from "../lib/money";

export default function Home() {
  return (
    <main>
      <h1>Nightshift shop</h1>
      <ul>
        {products.map((p) => (
          <li key={p.id}>
            {p.name}: {formatPrice(p.price)}
          </li>
        ))}
      </ul>
      <p>
        <a href="/checkout?mug=2&hoodie=1">Checkout</a> · <a href="/checkout?mug=2&hoodie=1&coupon=FIVEOFF">with FIVEOFF</a> ·{" "}
        <a href="/checkout?mug=2&hoodie=1&coupon=SAVE10">with SAVE10</a>
      </p>
    </main>
  );
}
