import { applyDiscount } from './discount.mjs';

export function subtotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);
}

export function total(items, coupon) {
  const base = subtotal(items);
  if (!coupon) return base;
  return Math.max(0, applyDiscount(base, coupon.percent));
}
