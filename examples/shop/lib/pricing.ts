import coupons from "../data/coupons.json";
import products from "../data/products.json";

export interface Coupon {
  code: string;
  type: "fixed" | "percent";
  /** dollars off, for fixed coupons */
  amount?: number;
  /** percent off, for percent coupons */
  percent?: number;
}

export interface LineItem {
  id: string;
  name: string;
  price: number;
  qty: number;
}

export function findCoupon(code: string | undefined): Coupon | undefined {
  if (!code) return undefined;
  return (coupons as Coupon[]).find((c) => c.code === code.trim().toUpperCase());
}

export function cart(ids: Record<string, number>): LineItem[] {
  return products.filter((p) => ids[p.id]).map((p) => ({ ...p, qty: ids[p.id] }));
}

export function subtotal(items: LineItem[]): number {
  return items.reduce((sum, i) => sum + i.price * i.qty, 0);
}

export function discount(sub: number, coupon: Coupon | undefined): number {
  if (!coupon) return 0;
  if (coupon.type === "percent") return Math.round(sub * coupon.percent!) / 100;
  // never discount below zero
  return coupon.amount! > sub ? sub : coupon.amount!;
}
