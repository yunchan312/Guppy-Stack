import test from 'node:test';
import assert from 'node:assert/strict';
import { subtotal, total } from '../src/cart.mjs';

const items = [
  { price: 12000, quantity: 2 },
  { price: 6000, quantity: 1 },
];

test('subtotal adds price times quantity', () => {
  assert.equal(subtotal(items), 30000);
});

test('total without a coupon equals the subtotal', () => {
  assert.equal(total(items, null), 30000);
});

test('a 10% coupon takes 10% off the subtotal', () => {
  assert.equal(total(items, { percent: 10 }), 27000);
});
