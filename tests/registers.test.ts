import assert from 'node:assert';
import { buildRegister, registerTable } from '../src/lib/registers';

const accounts: any[] = [{ id: 'cogs', systemCode: 'COST_OF_GOODS_SOLD' }];
const products: any[] = [
  { id: 'a', name: 'Prayer Mat 70x110', category: 'Goods', purchaseRate: 305.72, openingStock: 0, currentStock: 0 },
  { id: 'b', name: 'PRAYER MAT 80x120', category: 'Goods', purchaseRate: 473.36, openingStock: 0, currentStock: 0 },
];
const line = (productId: string, quantity: number, rate: number) => ({ productId, name: productId, quantity, rate });
const sale = (id: string, number: string, date: string, total: number, items: any[], extra: any = {}) => ({
  id, voucherNumber: number, voucherType: 'sales', date, partyName: id, grandTotal: total, paidAmount: total, remainingAmount: 0, status: 'paid', items, ...extra,
});
const vouchers: any[] = [
  sale('v2', 'INV2151', '2026-12-05', 660000, [line('b', 600, 475), line('a', 1000, 375)]),
  sale('v1', 'INV2150', '2026-12-05', 78000, [line('a', 200, 390)], { poNumber: 'PO-7' }),
  sale('v3', 'INV2152', '2026-12-08', 100, [line('a', 1, 100)]),
  sale('x', 'INV9', '2026-12-05', 5, [line('a', 1, 5)], { status: 'cancelled' }),
  { id: 'r', voucherNumber: 'SR1', voucherType: 'sales_return', date: '2026-12-05', partyName: 'v1', grandTotal: 390, paidAmount: 0, remainingAmount: 0, status: 'posted', items: [line('a', 1, 390)] },
];
const journalEntries: any[] = [
  { voucherId: 'v1', accountId: 'cogs', debit: 61145.61, credit: 0 },
  { voucherId: 'v2', accountId: 'cogs', debit: 589743.77, credit: 0 },
  { voucherId: 'r', accountId: 'cogs', debit: 0, credit: 305.72 },
];

const one = buildRegister({ side: 'sales', vouchers, products, journalEntries, accounts, dateFrom: '2026-12-05', dateTo: '2026-12-05' });
assert.deepStrictEqual(one.rows.map((r) => r.voucherNumber), ['INV2150', 'INV2151', 'SR1']);
const [first, second, ret] = one.rows;
assert.strictEqual(first.cost, 61145.61);
assert.strictEqual(first.profit, 16854.39);
assert.strictEqual(first.profitPercent, 27.56);
assert.strictEqual(first.poNumber, 'PO-7');
assert.strictEqual(first.quantity, 200);
assert.strictEqual(second.cost, 589743.77);
assert.strictEqual(second.profit, 70256.23);
assert.strictEqual(second.profitPercent, 11.91);
assert.strictEqual(Math.round((second.items[0].cost + second.items[1].cost) * 100), 58974377, 'item costs add up to the invoice cost');
assert.strictEqual(ret.value, -390);
assert.strictEqual(ret.cost, -305.72);
assert.strictEqual(one.totals.value, 737610);
assert.strictEqual(one.totals.quantity, 1799);
// another date shows only that day
assert.deepStrictEqual(buildRegister({ side: 'sales', vouchers, products, dateFrom: '2026-12-08', dateTo: '2026-12-08' }).rows.map((r) => r.voucherNumber), ['INV2152']);
// the downloaded table has the item lines under each invoice and a totals line
const table = registerTable('sales', one, (d) => d, (n) => n.toFixed(2));
assert.strictEqual(table.columns.length, 13);
assert.ok(table.rows.every((r) => r.length === 13) && table.footer.length === 13);
assert.strictEqual(table.rows.length, 3 + 4);
assert.strictEqual(registerTable('purchase', buildRegister({ side: 'purchase', vouchers }), String, String).columns.length, 9);
console.log('registers: all checks passed');

// Invoice of 100, 60 of it from an applied advance, then fully returned with no cash: only 40 came off the amount due.
{
  const inv = { id: 'a1', voucherType: 'sales', voucherNumber: 'A-1', date: '2026-12-20', partyAccountId: 'c', grandTotal: 100, paidAmount: 100, remainingAmount: 0, status: 'paid', journalLines: [{ accountCategory: 'Customers', debit: 100, credit: 0 }], items: [] };
  const ret = { ...inv, id: 'a2', voucherType: 'sales_return', voucherNumber: 'A-2', linkedVoucherId: 'a1', paidAmount: 0, remainingAmount: 100, status: 'posted' };
  const books = { side: 'sales' as const, vouchers: [inv, ret] as never, dateFrom: '2026-12-20', dateTo: '2026-12-20' };
  const advance = { voucherId: 'a1', partyAccountId: 'c', amount: 60, recordType: 'advance_applied' };
  assert.strictEqual(buildRegister({ ...books, payments: [advance] as never }).totals.outstanding, -60);
  console.log('PASS: an applied advance is not counted as a return taken off the amount due');
}
