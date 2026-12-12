import assert from 'node:assert/strict';
import { computeInventoryValuation, generateAgingReport, generateFinancialReports, generateProductAndCustomerAnalytics, previousPeriod } from '../src/lib/accountingEngine';
import { planReceipts, type InstallmentPlan } from '../src/lib/installments';
import { employeeMonth } from '../src/lib/payroll';
import type { Product, StockMovement, Voucher } from '../src/types/accounting';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };

const product = (over: Partial<Product> = {}) => ({ id: 'p', name: 'Item', openingStock: 0, currentStock: 10, purchaseRate: 100, ...over }) as Product;
let seq = 0;
const mv = (movementType: string, quantity: number, rate: number, over: Record<string, unknown> = {}) =>
  ({ id: `m${++seq}`, productId: 'p', movementType, quantity, rate, date: '2026-01-01', voucherId: '', voucherNumber: 'X', createdAt: { seconds: seq }, ...over }) as unknown as StockMovement;
const bought = mv('purchase', 10, 100, { voucherId: 'b1', notes: 'PURCHASE P-1 | cost 100' });
const bill = { id: 'b1', voucherType: 'purchase', discountAmount: 100, subtotal: 1000, taxAmount: 0, items: [{ productId: 'p', quantity: 10, rate: 100, discountAmount: 0 }] } as unknown as Voucher;
const fifo = (products: Product[], moves: StockMovement[], bills: Voucher[] = []) => computeInventoryValuation(products, moves, 'fifo', bills);

check('a cancelled sale goes back at its cost, not at the sale price', () => {
  const moves = [bought, mv('sale', 4, 250, { voucherId: 's1', notes: 'SALES S-1 | issued 100' }), mv('in', 4, 250, { voucherId: 's1', notes: 'Cancelled #S-1: x' })];
  assert.equal(fifo([product()], moves).totalFifoValue, 1000);
});
check('a sales return comes back at the cost it left at', () => {
  const moves = [bought, mv('sale', 4, 250, { voucherId: 's1' }), mv('sales_return', 2, 250, { voucherId: 'r1' })];
  assert.equal(fifo([product({ currentStock: 8 })], moves).totalFifoValue, 800);
});
check('a cancelled purchase takes off its own layer', () => {
  const moves = [mv('purchase', 5, 50, { voucherId: 'a' }), mv('purchase', 5, 80, { voucherId: 'c' }), mv('out', 5, 80, { voucherId: 'c', notes: 'Cancelled #P: x' })];
  assert.equal(fifo([product({ currentStock: 5 })], moves).totalFifoValue, 250);
});
check('purchase discount is taken off the stock value, under both methods', () => {
  const v = computeInventoryValuation([product()], [bought], 'weighted_avg', [bill]);
  assert.equal(v.totalWeightedValue, 900);
  assert.equal(v.totalFifoValue, 900);
  const half = computeInventoryValuation([product({ currentStock: 5 })], [bought, mv('sale', 5, 200, { voucherId: 's' })], 'weighted_avg', [bill]);
  assert.equal(half.totalWeightedValue, 450);
  const gone = computeInventoryValuation([product()], [bought, mv('out', 10, 100, { voucherId: 'b1', notes: 'Cancelled #P: x' }), mv('purchase', 10, 100, { voucherId: 'b2' })], 'weighted_avg', [bill]);
  assert.equal(gone.totalWeightedValue, 1000);
});
check('an old tax-inclusive bill without a cost mark is valued without the tax', () => {
  const old = { id: 'b', voucherType: 'purchase', taxMode: 'inclusive', subtotal: 1180, taxAmount: 180, discountAmount: 0, items: [] } as unknown as Voucher;
  assert.equal(fifo([product()], [mv('purchase', 10, 118, { voucherId: 'b' })], [old]).totalFifoValue, 1000);
});

const inv = (over: Record<string, unknown>) => ({ voucherType: 'sales', status: 'posted', date: '2026-01-01', partyAccountId: 'c', partyName: 'C', items: [], grandTotal: 0, paidAmount: 0, remainingAmount: 0, discountAmount: 0, subtotal: 0, taxAmount: 0, ...over }) as unknown as Voucher;
check('aging at a chosen date gives back later receipts and leaves out later invoices', () => {
  const vouchers = [
    inv({ id: 'i', voucherNumber: 'S1', grandTotal: 500, paidAmount: 500, status: 'paid' }),
    inv({ id: 'r', voucherType: 'receipt', voucherNumber: 'R1', date: '2026-03-01', linkedVoucherId: 'i', grandTotal: 500 }),
    inv({ id: 'j', voucherNumber: 'S2', date: '2026-04-01', grandTotal: 70, remainingAmount: 70 }),
  ];
  assert.equal(generateAgingReport({ vouchers, side: 'receivable', asOfDate: '2026-02-01', atDate: true }).totals.totalOutstanding, 500);
  assert.equal(generateAgingReport({ vouchers, side: 'receivable', asOfDate: '2026-05-01' }).totals.totalOutstanding, 70);
});
check('invoice-level tax and discount: tax summary and product revenue', () => {
  const sale = inv({ id: 's', taxScope: 'invoice', taxMode: 'inclusive', subtotal: 1180, discountAmount: 118, taxAmount: 162, taxableAmount: 900, taxRatePercent: 18, grandTotal: 1062,
    items: [{ productId: 'p', name: 'Item', quantity: 10, rate: 118, taxableAmount: 1180, taxAmount: 0, discountAmount: 0 }] });
  const fin = generateFinancialReports({ accounts: [], journalEntries: [], vouchers: [sale], products: [], taxRates: [] });
  assert.equal(fin.taxSummary[0].outputTax, 162);
  assert.equal(fin.taxSummary[0].salesTaxable, 900);
  assert.equal(generateProductAndCustomerAnalytics({ vouchers: [sale], products: [product()] }).productStats[0].salesRevenue, 900);
});

const plan = (id: string, startDate: string, totalAmount = 100) => ({ id, partyAccountId: 'c', startDate, totalAmount, status: 'active', installments: [] }) as unknown as InstallmentPlan;
const sum = (list: Voucher[]) => list.reduce((s, v) => s + v.grandTotal, 0);
check('a receipt is shared between two plans, not counted twice; refunds are left out', () => {
  const plans = [plan('a', '2026-01-01'), plan('b', '2026-01-02')];
  const r = inv({ id: 'r', voucherType: 'receipt', date: '2026-02-01', grandTotal: 130 });
  assert.equal(sum(planReceipts(plans[0], [r], plans)), 100);
  assert.equal(sum(planReceipts(plans[1], [r], plans)), 30);
  const refund = inv({ id: 'x', voucherType: 'payment', linkedVoucherId: 'r', grandTotal: 50 });
  assert.equal(sum(planReceipts(plans[0], [r, refund])), 80);
  const later = inv({ id: 'later', date: '2026-03-01' });
  // The sale the plan is for may be entered after the plan: paying it still counts.
  assert.equal(sum(planReceipts(plans[0], [later, inv({ id: 'q', voucherType: 'receipt', date: '2026-03-02', linkedVoucherId: 'later', grandTotal: 40 })])), 40);
});
check('marking staff left keeps the unslipped salary up to that month, and nothing after', () => {
  const employee = { monthlySalary: 1000, status: 'left' as const, joinDate: '', updatedAt: { seconds: Date.UTC(2026, 2, 15) / 1000 } };
  const slips = [{ id: 'x', employeeId: 'e', month: '2026-01', net: 1000 }] as never;
  const payments = [{ id: 'p', employeeId: 'e', month: '2026-03', date: '2026-03-07', amount: 250, kind: 'salary', voucherId: 'v' }] as never;
  const vouchers = [{ id: 'v', status: 'posted' }] as never;
  const at = (month: string, staff = employee) => employeeMonth({ employeeId: 'e', month, slips, payments, vouchers, employee: staff });
  assert.equal(at('2026-03').balance, 2750);
  assert.equal(at('2026-06').balance, 2750);
  assert.equal(at('2026-06').net, 0);
  // The record corrected in December adds no months after the last one worked.
  const edited = { ...employee, updatedAt: { seconds: Date.UTC(2026, 11, 1) / 1000 } };
  assert.equal(at('2026-12', edited).balance, 2750);
  assert.equal(at('2026-04', edited).net, 0);
});
check('the previous period follows calendar months', () => {
  assert.deepEqual(previousPeriod('2026-03-01', '2026-03-31', '2026-04-05'), { prevFrom: '2026-02-01', prevTo: '2026-02-28' });
  assert.deepEqual(previousPeriod('', '', '2026-03-30'), { prevFrom: '2026-02-01', prevTo: '2026-02-28' });
  assert.deepEqual(previousPeriod('2026-01-01', '2026-12-31', '2026-12-31'), { prevFrom: '2025-01-01', prevTo: '2025-12-31' });
  assert.deepEqual(previousPeriod('2026-03-01', '2026-03-01', '2026-03-01'), { prevFrom: '2026-02-28', prevTo: '2026-02-28' });
  assert.deepEqual(previousPeriod('2026-03-10', '2026-03-19', '2026-03-19'), { prevFrom: '2026-02-28', prevTo: '2026-03-09' });
});
console.log(`${n} checks passed (report reading fixes)`);
