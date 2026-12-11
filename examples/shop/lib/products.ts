import products from "../data/products.json";

export interface Product {
  id: string;
  name: string;
  price: number;
  tags: string[];
  stock: number;
  addedAt: string;
}

// products.json is exported from the CMS, so it is not type-checked against Product
const catalog = products as unknown as Product[];

export function allProducts(): Product[] {
  return catalog;
}

export function findProduct(id: string): Product | undefined {
  return allProducts().find((p) => p.id === id);
}

export function searchProducts(query: string | undefined): Product[] {
  const q = (query ?? "").trim().toLowerCase();
  if (!q) return allProducts();
  return allProducts().filter((p) => p.name.toLowerCase().includes(q) || p.tags.some((t) => t.includes(q)));
}

export const PAGE_SIZE = 4;

export function paginate<T>(items: T[], page: number): { items: T[]; pages: number } {
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const p = Math.min(Math.max(1, page), pages);
  return { items: items.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE), pages };
}

export function inStock(p: Product): boolean {
  return p.stock > 0;
}

export function tagLine(p: Product): string {
  return p.tags.join(" · ");
}

export function addedLabel(p: Product): string {
  return new Date(p.addedAt).toISOString().slice(0, 10);
}
