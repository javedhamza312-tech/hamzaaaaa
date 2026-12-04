/**
 * Average item cost from purchases, recipes and the production summary.
 * Run: npx tsx tests/costing.test.ts
 */
import assert from 'node:assert/strict';
import { noteUnitCost, purchaseUnitCost, reviseCost, withCostNote } from '../src/lib/costing';
import { findRecipe, summarizeProduction } from '../src/lib/manufacturing';
import type { Voucher, VoucherLineItem } from '../src/types/accounting';

// 10 held at 50, 10 bought at 80 -> 65; cancelling that bill gives 50 again.
const after = reviseCost(10, 50, [{ quantity: 10, unitCost: 80 }]);
assert.equal(after, 65);
assert.equal(reviseCost(20, after, [{ quantity: -10, unitCost: 80 }]), 50);
// An item made without a cost takes the purchase rate.
assert.equal(reviseCost(0, 0, [{ quantity: 5, unitCost: 80 }]), 80);
// Selling below zero does not drag the average down.
assert.equal(reviseCost(-3, 50, [{ quantity: 5, unitCost: 80 }]), 80);
// Two lines of the same item in one bill.
assert.equal(reviseCost(0, 0, [{ quantity: 1, unitCost: 10 }, { quantity: 3, unitCost: 30 }]), 25);
// Taking back more than is left keeps the cost.
assert.equal(reviseCost(2, 65, [{ quantity: -10, unitCost: 80 }]), 65);

assert.equal(purchaseUnitCost(118, { subtotal: 1180, taxAmount: 180, taxMode: 'inclusive' }), 100);
assert.equal(purchaseUnitCost(100, { subtotal: 1000, taxAmount: 180, taxMode: 'exclusive' }), 100);

assert.equal(noteUnitCost(withCostNote('PURCHASE PB-1', 80.25)), 80.25);
assert.equal(noteUnitCost('PURCHASE PB-1'), null);
assert.equal(noteUnitCost(undefined), null);

const item = (role: 'consumed' | 'produced', productId: string, quantity: number, lineTotal: number) =>
  ({ role, productId, name: productId, unit: 'Pcs', quantity, lineTotal }) as VoucherLineItem;
const journal = (voucherNumber: string, date: string, items: VoucherLineItem[], status = 'posted') =>
  ({ voucherNumber, date, status, convertedFromType: 'manufacturing', items, subtotal: 100, otherCharges: 20, grandTotal: 120 }) as Voucher;
const list = [
  journal('MFG9', '2026-11-01', [item('consumed', 'cloth', 8, 80), item('produced', 'mat', 4, 120)]),
  journal('MFG10', '2026-11-01', [item('consumed', 'cloth', 5, 100), item('produced', 'mat', 2, 120)]),
  journal('MFG11', '2026-11-05', [item('produced', 'mat', 100, 120)], 'cancelled'),
];
const recipe = findRecipe(list, 'mat', 10)!;
assert.equal(recipe.journal.voucherNumber, 'MFG10');
assert.equal(recipe.factor, 5);
assert.equal(findRecipe(list, 'mat')!.factor, 1);
assert.equal(findRecipe(list, 'cloth'), null);

const summary = summarizeProduction(list);
assert.equal(summary.journals, 2);
assert.deepEqual([summary.produced[0].quantity, summary.produced[0].value], [6, 240]);
assert.deepEqual([summary.consumed[0].quantity, summary.consumed[0].value], [13, 180]);
assert.equal(summary.totalCost, 240);

console.log('costing: all tests passed');
