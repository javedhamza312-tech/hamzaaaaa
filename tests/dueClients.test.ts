import assert from 'node:assert/strict';
import { dueClients, isOverdueInvoice } from '../src/lib/dueClients.ts';
import type { Voucher } from '../src/types/accounting';

const inv = (over: Partial<Voucher>): Voucher =>
  ({ id: 'v', voucherType: 'sales', status: 'unpaid', grandTotal: 100, paidAmount: 0, remainingAmount: 100, partyAccountId: 'a', partyName: 'Ali', dueDate: '2026-12-01', ...over }) as unknown as Voucher;
const today = '2026-12-09';

const list = [
  inv({ id: '1', remainingAmount: 100.1, dueDate: '2026-12-01' }),
  inv({ id: '2', remainingAmount: 200.2, dueDate: '2026-11-20' }),
  inv({ id: '3', partyAccountId: 'b', partyName: 'Bilal', remainingAmount: 50, dueDate: '2027-01-01' }),
  inv({ id: '4', partyAccountId: 'c', partyName: 'Chand', remainingAmount: 0, status: 'paid' }),
  inv({ id: '5', partyAccountId: 'd', partyName: 'Draft', status: 'draft', remainingAmount: 70, dueDate: '2026-11-01' }),
  inv({ id: '6', partyAccountId: 'e', partyName: 'Gone', status: 'cancelled', remainingAmount: 70, dueDate: '2026-11-01' }),
  inv({ id: '7', voucherType: 'purchase', partyAccountId: 'f', partyName: 'Supplier', remainingAmount: 900, dueDate: '2026-11-01' }),
  inv({ id: '8', partyAccountId: '', partyName: 'Walk-in', remainingAmount: 30, dueDate: '' }),
  inv({ id: '9', partyAccountId: 'b', partyName: 'Bilal', remainingAmount: 25, dueDate: '2026-12-08' }),
];

const overdue = dueClients(list, 'overdue', today);
assert.deepEqual(overdue.map((r) => [r.name, r.count, r.amount, r.oldestDue]), [
  ['Ali', 2, 300.3, '2026-11-20'],
  ['Bilal', 1, 25, '2026-12-08'],
]);
const unpaid = dueClients(list, 'unpaid', today);
assert.deepEqual(unpaid.map((r) => [r.name, r.count, r.amount]), [
  ['Ali', 2, 300.3],
  ['Bilal', 2, 75],
  ['Walk-in', 1, 30],
]);
assert.equal(unpaid.find((r) => r.name === 'Walk-in')!.accountId, '');
// Cancelled, draft, paid and purchase bills never appear; amounts add up exactly (no 0.1 + 0.2 drift).
assert.equal(unpaid.reduce((s, r) => s + r.amount, 0), 405.3);
assert.equal(isOverdueInvoice(list[0], today), true);
assert.equal(isOverdueInvoice(list[2], today), false);
assert.equal(isOverdueInvoice(list[7], today), false); // no due date: not overdue
assert.equal(isOverdueInvoice(list[3], today), false); // paid
// A due date of today is not yet overdue; marking overdue sets yesterday.
assert.equal(isOverdueInvoice(inv({ dueDate: today }), today), false);
assert.equal(isOverdueInvoice(inv({ dueDate: '2026-12-08' }), today), true);
console.log('dueClients: all checks passed');
