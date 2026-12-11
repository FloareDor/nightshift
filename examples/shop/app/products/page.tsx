import { formatPrice } from "../../lib/money";
import { inStock, paginate, searchProducts } from "../../lib/products";

export const dynamic = "force-dynamic";

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const { q, page } = await searchParams;
  const { items, pages } = paginate(searchProducts(q), Number(page) || 1);
  return (
    <main>
      <h1>{q ? `Results for "${q}"` : "All products"}</h1>
      <ul>
        {items.map((p) => (
          <li key={p.id}>
            <a href={`/products/${p.id}`}>{p.name}</a>: {formatPrice(p.price)} {inStock(p) ? "" : "(sold out)"}
          </li>
        ))}
      </ul>
      <p>{pages} page(s)</p>
    </main>
  );
}
