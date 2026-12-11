import { notFound } from "next/navigation";
import { formatPrice } from "../../../lib/money";
import { addedLabel, findProduct, inStock, tagLine } from "../../../lib/products";

export const dynamic = "force-dynamic";

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const product = findProduct(id);
  if (!product) notFound();
  return (
    <main>
      <h1>{product.name}</h1>
      <p>{formatPrice(product.price)}</p>
      <p>{tagLine(product)}</p>
      <p>{inStock(product) ? `${product.stock} in stock` : "Sold out"}</p>
      <p>New since {addedLabel(product)}</p>
    </main>
  );
}
