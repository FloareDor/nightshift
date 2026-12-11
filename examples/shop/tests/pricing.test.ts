import { describe, expect, it } from "vitest";
import { formatPrice } from "../lib/money";
import { cart, discount, findCoupon, subtotal } from "../lib/pricing";

describe("pricing", () => {
  const items = cart({ mug: 2, hoodie: 1 });

  it("adds up the cart", () => {
    expect(subtotal(items)).toBe(90);
  });

  it("applies fixed coupons", () => {
    expect(discount(90, findCoupon("fiveoff"))).toBe(5);
  });

  it("formats prices", () => {
    expect(formatPrice(4.5)).toBe("$4.50");
  });
});
