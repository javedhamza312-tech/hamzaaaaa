/** What an invoice has still received after a linked receipt/note/refund is cancelled. Run: npx tsx tests/settlement.test.ts */
import assert from 'node:assert/strict';
import { paidAfterRemoving } from '../src/lib/settlement.ts';
import type { Voucher } from '../src/types/accounting.ts';

const v = (id: string, voucherType: string, grandTotal: number, extra: Partial<Voucher> = {}) =>
  ({ id, voucherType, grandTotal, paidAmount: 0, status: 'posted', ...extra }) as Voucher;
const invoice = (paidAmount: number) => v('inv', 'sales', 100, { paidAmount });
const cash = (amount: number) => ({ amount, recordType: 'payment' as const });
let n = 0;
const check = (name: string, actual: number, expected: number) => {
  assert.equal(actual, expected, name);
  n++;
  console.log('PASS: ' + name);
};

const r40 = v('r40', 'receipt', 40);
check('cancelling the only receipt', paidAfterRemoving(invoice(40), r40, [r40], []), 0);
check('money paid while saving the invoice stays', paidAfterRemoving(invoice(100), r40, [r40], [cash(60)]), 60);
const r100 = v('r100', 'receipt', 100);
check('a receipt with an advance part only gives back what it settled', paidAfterRemoving(invoice(100), r100, [r100], [cash(60)]), 60);
const note = v('cn', 'credit_note', 30);
check('credit note on a paid invoice leaves it paid', paidAfterRemoving(invoice(100), note, [note], [cash(100)]), 100);
check('credit note that did settle is taken back', paidAfterRemoving(invoice(30), note, [note], []), 0);
const refund = v('ref', 'payment', 25);
check('cancelling a refund counts the money again', paidAfterRemoving(invoice(75), refund, [refund], [cash(100)]), 100);
check('other receipts still count', paidAfterRemoving(invoice(90), r40, [r40, v('r50', 'receipt', 50)], []), 50);
check('cancelled receipts do not count', paidAfterRemoving(invoice(40), r40, [r40, v('x', 'receipt', 50, { status: 'cancelled' })], []), 0);
check('records missing (old data): never below the plain subtraction', paidAfterRemoving(invoice(100), r40, [r40], []), 60);
console.log(`All ${n} settlement checks passed.`);
