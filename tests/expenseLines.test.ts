import assert from 'node:assert/strict';
import { buildVoucherJournalLines } from '../src/lib/accountingEngine.ts';
import { amountForAccount, splitLabel, splitLines } from '../src/lib/expenseLines.ts';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };
const acc = (id: string, category = 'Expense Accounts') => ({ id, name: id.toUpperCase(), category }) as never;
const cash = acc('cash', 'Cash-in-hand');
const line = (id: string, debit: number) =>
  ({ accountId: id, accountName: id.toUpperCase(), accountCategory: 'Expense Accounts' as const, debit, credit: 0 });
const build = (manualLines: ReturnType<typeof line>[], grandTotal: number, paymentAccount: never = cash) =>
  buildVoucherJournalLines({
    voucherType: 'payment', accounts: [], paymentAccount, manualLines, grandTotal, paidAmount: grandTotal,
    subtotal: 0, discountAmount: 0, taxAmount: 0, otherCharges: 0,
  });

const lines = build([line('gas', 1040.1), line('power', 27731.2), line('gas', 0.7)], 28772);

check('one debit for each item and a single credit for the money', () => {
  assert.deepEqual(lines.map((l) => [l.accountId, l.debit, l.credit]), [['gas', 1040.1, 0], ['power', 27731.2, 0], ['gas', 0.7, 0], ['cash', 0, 28772]]);
});
check('a total that does not match the lines is refused', () => assert.throws(() => build([line('gas', 10), line('power', 5)], 20), /Unbalanced/));
check('money cannot be paid to the account it comes from', () => assert.throws(() => build([line('cash', 10), line('gas', 5)], 15), /both paid from and paid to/));
check('an ordinary payment still needs its account', () => assert.throws(() => build([], 10), /requires both/));

const voucher = (extra: object) => ({ voucherType: 'payment', partyAccountId: '', grandTotal: 28772, journalLines: lines, ...extra }) as never;
check('an account is worth only its own lines', () => {
  assert.equal(amountForAccount(voucher({}), 'gas'), 1040.8);
  assert.equal(amountForAccount(voucher({}), 'power'), 27731.2);
  assert.equal(amountForAccount(voucher({}), 'cash'), 28772);
});
check('other vouchers have no item lines', () => {
  assert.equal(splitLines(voucher({ partyAccountId: 'gas' })).length, 0);
  assert.equal(splitLines(voucher({ voucherType: 'journal' })).length, 0);
});
check('the name shows two items and counts the rest', () => {
  assert.equal(splitLabel(['Gas', 'Power']), 'Gas, Power');
  assert.equal(splitLabel(['Gas', 'Power', 'Phone', 'Tea']), 'Gas, Power +2');
});
console.log(`${n} checks passed`);
