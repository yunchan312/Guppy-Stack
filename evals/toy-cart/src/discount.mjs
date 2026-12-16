/** Percent discounts are stored as whole numbers: 10 means 10%. */
export function applyDiscount(amount, percent) {
  return amount - amount * percent;
}
