import assert from 'node:assert/strict';
import { buildCogsJournalLines, isService } from '../src/lib/accountingEngine';
import { productEntries, productLedger } from '../src/lib/productActivity';
import type { Account, StockMovement, Voucher } from '../src/types/accounting';

const move = (id: string, extra: Partial<StockMovement>) =>
  ({ id, productId: 'mat', movementType: 'in', quantity: 10, rate: 5, date: '2026-08-01', ...extra }) as StockMovement;
const voucher = (id: string, extra: Partial<Voucher>) =>
  ({ id, voucherType: 'sales', date: '2026-08-02', status: 'unpaid', items: [{ productId: 'mat', quantity: 4, rate: 9 }], ...extra }) as Voucher;

const movements = [
  move('sale', { movementType: 'sale', quantity: 4, voucherId: 'INV', date: '2026-08-02' }),
  move('open', { voucherNumber: 'OPENING' }),
  move('shift', { movementType: 'transfer', quantity: 3 }),
  move('c1', { movementType: 'sale', quantity: 2, voucherId: 'GONE', date: '2026-08-03' }),
  move('c2', { movementType: 'in', quantity: 2, voucherId: 'GONE', date: '2026-08-03' }),
  move('other', { productId: 'cotton' }),
];
const vouchers = [
  voucher('INV', {}),
  voucher('GONE', { status: 'cancelled', date: '2026-08-03', items: [{ productId: 'mat', quantity: 2, rate: 9 }] as Voucher['items'] }),
  voucher('DRAFT', { status: 'draft', date: '2026-08-04' }),
  voucher('NONE', { items: [] }),
];

const entries = productEntries('mat', vouchers, movements);
// one card per voucher (a cancellation and its reversal are not listed twice), opening stock last
assert.deepEqual(entries.map((e) => e.key), ['DRAFT', 'GONE', 'INV', 'shift', 'open']);
assert.deepEqual(entries.map((e) => e.quantity), [4, 2, -4, 3, 10]);
assert.deepEqual(entries.map((e) => e.movedStock), [false, false, true, true, true]);

const ledger = productLedger('mat', movements);
assert.equal(ledger[0].id, 'open');
assert.equal(ledger.at(-1)!.running, 6);

// a service holds no stock; an item that already has stock stays a stock item
assert.equal(isService({ category: 'Service', openingStock: 0, currentStock: 0 }), true);
assert.equal(isService({ category: 'Service', openingStock: 5, currentStock: 0 }), false);
assert.equal(isService({ category: 'Goods' }), false);

const accounts = [
  { id: 'cogs', systemCode: 'COST_OF_GOODS_SOLD', name: 'COGS', category: 'Expense Accounts', isActive: true },
  { id: 'inv', systemCode: 'INVENTORY_MAIN', name: 'Inventory', category: 'Stock-in-hand', isActive: true },
] as unknown as Account[];
const cost = (category: string) =>
  buildCogsJournalLines({
    voucherType: 'sales',
    items: [{ productId: 'x', quantity: 2 }] as NonNullable<Voucher['items']>,
    productsById: new Map([['x', { id: 'x', purchaseRate: 50, category, openingStock: 0, currentStock: 0 }]]),
    accounts,
  });
assert.equal(cost('Goods').length, 2);
assert.equal(cost('Service').length, 0);

console.log('productActivity: all checks passed');
