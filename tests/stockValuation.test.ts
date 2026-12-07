import assert from 'node:assert/strict';
import { computeInventoryValuation } from '../src/lib/accountingEngine.ts';
import type { Product, StockMovement } from '../src/types/accounting.ts';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };
const at = (ms: number) => ({ toMillis: () => ms });

const product = (over: Partial<Product>): Product =>
  ({ id: 'p1', userId: 'u', name: 'bardana', currentStock: 0, openingStock: 0, purchaseRate: 0, valuationMethod: 'weighted_avg', ...over }) as unknown as Product;
const move = (over: Partial<StockMovement>): StockMovement =>
  ({ id: Math.random().toString(36), userId: 'u', productId: 'p1', productName: 'bardana', ...over }) as StockMovement;

// The case seen on a real screen: 80 pieces left, purchase rate 0.00, several entries on the same day.
const bardana = [
  move({ movementType: 'out', quantity: -100, rate: 340, date: '2026-12-06', voucherNumber: 'MFG1', createdAt: at(5000) }),
  move({ movementType: 'in', quantity: 180, rate: 250, date: '2026-12-05', voucherNumber: 'STK-KXZG4570', createdAt: at(3000) }),
  move({ movementType: 'out', quantity: 5000, rate: 50, date: '2026-12-05', voucherNumber: 'STK-N95FP9LL', createdAt: at(2000) }),
  move({ movementType: 'in', quantity: 5000, rate: 50, date: '2026-12-05', voucherNumber: 'STK-B4P1S95H', createdAt: at(1000) }),
];

check('same-day entries are taken in the order they were saved (FIFO)', () => {
  const v = computeInventoryValuation([product({ currentStock: 80 })], bardana, 'fifo');
  assert.equal(v.items[0].fifoValue, 20000); // 80 left, all from the 180 @ 250 layer
});
check('FIFO does not depend on the order the list arrives in', () => {
  const a = computeInventoryValuation([product({ currentStock: 80 })], bardana, 'fifo').items[0].fifoValue;
  const b = computeInventoryValuation([product({ currentStock: 80 })], [...bardana].reverse(), 'fifo').items[0].fifoValue;
  assert.equal(a, b);
});
check('stock with no cost rate is valued from its recorded movements, not at zero', () => {
  const v = computeInventoryValuation([product({ currentStock: 80, purchaseRate: 0 })], bardana, 'weighted_avg');
  assert.equal(v.items[0].weightedAvgValue, 20000);
  assert.equal(v.items[0].selectedValue, v.items[0].fifoValue);
  assert.equal(v.totalSelectedValue, 20000);
});
check('an item with a cost rate keeps using it', () => {
  const v = computeInventoryValuation([product({ currentStock: 80, purchaseRate: 300 })], bardana, 'weighted_avg');
  assert.equal(v.items[0].weightedAvgValue, 24000);
});
check('an item with no stock is worth nothing', () => {
  const v = computeInventoryValuation([product({ currentStock: 0 })], bardana, 'weighted_avg');
  assert.equal(v.items[0].weightedAvgValue, 0);
});
check('an item with stock but no movements and no rate stays at zero (nothing to value it by)', () => {
  const v = computeInventoryValuation([product({ currentStock: 10, purchaseRate: 0 })], [], 'weighted_avg');
  assert.equal(v.items[0].weightedAvgValue, 0);
});
check('an entry not yet confirmed by the server counts as the newest', () => {
  const list = [
    move({ movementType: 'in', quantity: 10, rate: 10, date: '2026-12-05', createdAt: at(1000) }),
    move({ movementType: 'out', quantity: 10, rate: 10, date: '2026-12-05', createdAt: null }),
  ];
  const v = computeInventoryValuation([product({ currentStock: 0 })], list, 'fifo');
  assert.equal(v.items[0].fifoValue, 0);
});
console.log(`${n} passed`);

// --- the business-wide method: one choice values the stock everywhere --------------------------------------
import { generateFinancialReports } from '../src/lib/accountingEngine.ts';
import { buildBalanceSheet } from '../src/lib/balanceSheet.ts';

// 10 bought at 10, 10 bought at 30, 10 sold: weighted average leaves 10 @ 20 = 200, FIFO leaves 10 @ 30 = 300.
const widget = product({ id: 'w', name: 'widget', currentStock: 10, purchaseRate: 20 });
const widgetMoves = [
  move({ productId: 'w', movementType: 'purchase', quantity: 10, rate: 10, date: '2026-12-01', createdAt: at(1) }),
  move({ productId: 'w', movementType: 'purchase', quantity: 10, rate: 30, date: '2026-12-02', createdAt: at(2) }),
  move({ productId: 'w', movementType: 'sale', quantity: -10, rate: 40, date: '2026-12-03', createdAt: at(3) }),
];
const reportInput = { accounts: [], journalEntries: [], vouchers: [], products: [widget], taxRates: [], stockMovements: widgetMoves };

check('the chosen method decides the stock value', () => {
  assert.equal(computeInventoryValuation([widget], widgetMoves, 'weighted_avg').totalSelectedValue, 200);
  assert.equal(computeInventoryValuation([widget], widgetMoves, 'fifo').totalSelectedValue, 300);
});
check('Balance Sheet closing stock follows the chosen method', () => {
  assert.equal(generateFinancialReports({ ...reportInput, valuationMethod: 'weighted_avg' }).closingStockValue, 200);
  assert.equal(generateFinancialReports({ ...reportInput, valuationMethod: 'fifo' }).closingStockValue, 300);
  assert.equal(generateFinancialReports(reportInput).closingStockValue, 200); // nothing chosen = average cost, as before
  const sheet = (m?: 'fifo' | 'weighted_avg') => JSON.stringify(buildBalanceSheet({ ...reportInput, valuationMethod: m }));
  assert.ok(sheet('fifo').includes('300') && sheet('weighted_avg').includes('200'));
  assert.notEqual(sheet('fifo'), sheet('weighted_avg'));
});
console.log('stock method checks done');
