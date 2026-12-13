/** Data check: correct books are not listed, faulty ones are. Run: npx tsx tests/dataCheck.test.ts */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DATA_CHECK_TEXT, dataCheckWords, runDataCheck, type DataCheckInput } from '../src/lib/dataCheck.ts';
import { URDU } from '../src/lib/autoTranslate.ts';
import { LANGUAGE_CODES } from '../src/lib/languages.ts';
import { EDIT_REASON } from '../src/lib/correctVoucher.ts';
import type { JournalEntry, PaymentRecord, Product, StockMovement, Voucher } from '../src/types/accounting.ts';

let n = 0;
const check = (name: string, actual: unknown, expected: unknown) => {
  assert.deepEqual(actual, expected, name);
  n++;
  console.log('PASS: ' + name);
};

const run = (input: Partial<DataCheckInput>) =>
  runDataCheck({ allVouchers: [], allJournalEntries: [], products: [], stockMovements: [], payments: [], ...input });
const kinds = (input: Partial<DataCheckInput>) => run(input).map((f) => f.kind);

const cash = (debit: number, credit: number) => ({ accountId: 'cash', accountName: 'Cash', accountCategory: 'Cash-in-hand' as const, debit, credit });
const other = (debit: number, credit: number) => ({ accountId: 'x', accountName: 'X', accountCategory: 'Income Accounts' as const, debit, credit });
/** Money in (positive) or out (negative) of the till. */
const till = (x: number) => (x === 0 ? [] : x > 0 ? [cash(x, 0), other(0, x)] : [cash(0, -x), other(-x, 0)]);
const at = (minutes: number) => ({ seconds: 1_700_000_000 + minutes * 60 });
const item = (quantity: number, productId = 'p1') => ({ productId, name: 'Tea', quantity, rate: 10 }) as never;

let ids = 0;
const voucher = (voucherType: Voucher['voucherType'], grandTotal: number, extra: Partial<Voucher> = {}): Voucher => {
  const id = `v${++ids}`;
  return {
    id, userId: 'u', voucherType, voucherNumber: id.toUpperCase(), date: '2026-05-01', grandTotal, paidAmount: grandTotal, remainingAmount: 0,
    status: 'paid', createdAt: at(ids * 100), updatedAt: at(ids * 100), ...extra,
  };
};
const cashSale = (total = 100, extra: Partial<Voucher> = {}) => voucher('sales', total, { journalLines: till(total), items: [item(total / 10)], ...extra });
const creditSale = (total = 100, extra: Partial<Voucher> = {}) =>
  voucher('sales', total, { partyAccountId: 'c1', paidAmount: 0, remainingAmount: total, status: 'unpaid', journalLines: [], items: [item(total / 10)], ...extra });
const salesReturn = (of: Voucher, total: number, paidOut: number, extra: Partial<Voucher> = {}) =>
  voucher('sales_return', total, { linkedVoucherId: of.id, partyAccountId: of.partyAccountId, journalLines: till(-paidOut), items: [item(total / 10)], ...extra });
const refund = (of: Voucher, amount: number) =>
  voucher('payment', amount, { linkedVoucherId: of.id, partyAccountId: of.partyAccountId, journalLines: till(-amount), status: 'posted' });
const receipt = (of: Voucher, amount: number, extra: Partial<Voucher> = {}) =>
  voucher('receipt', amount, { linkedVoucherId: of.id, partyAccountId: of.partyAccountId, journalLines: till(amount), status: 'posted', ...extra });

// --- cash given back twice
let s = cashSale();
check('cash sale fully returned: nothing', kinds({ allVouchers: [s, salesReturn(s, 100, 100)] }), []);
s = cashSale();
check('cash sale fully refunded: nothing', kinds({ allVouchers: [s, refund(s, 100)] }), []);
s = cashSale();
check('refund then goods back for no money: nothing', kinds({ allVouchers: [s, refund(s, 100), salesReturn(s, 0, 0, { items: [item(10)] })] }), []);
s = cashSale();
check(
  'an old cash-to-cash refund moved no money: nothing',
  kinds({ allVouchers: [s, voucher('payment', 100, { linkedVoucherId: s.id, journalLines: [cash(100, 0), cash(0, 100)] }), salesReturn(s, 100, 100)] }),
  []
);
s = cashSale();
check('refunded and also returned for cash', kinds({ allVouchers: [s, refund(s, 100), salesReturn(s, 100, 100)] }), ['cash_twice']);
const bought = voucher('purchase', 80, { journalLines: till(-80) });
check(
  'the same on a cash purchase',
  kinds({
    allVouchers: [
      bought,
      voucher('receipt', 80, { linkedVoucherId: bought.id, journalLines: till(80) }),
      voucher('purchase_return', 80, { linkedVoucherId: bought.id, journalLines: till(80) }),
    ],
  }),
  ['cash_twice']
);
s = creditSale(100, { paidAmount: 100, remainingAmount: 0, status: 'paid' });
let r = receipt(s, 100);
check('credit sale paid then returned for cash: nothing', kinds({ allVouchers: [s, r, salesReturn(s, 100, 100)] }), []);
s = creditSale();
check('credit sale: paid, refunded, goods back for nothing', kinds({ allVouchers: [s, receipt(s, 100), refund(s, 100), salesReturn(s, 100, 0)] }), []);
s = creditSale(100, { paidAmount: 100, remainingAmount: 0, status: 'paid' });
check(
  'credit sale paid by two receipts, one refunded and partly returned: nothing',
  kinds({ allVouchers: [s, receipt(s, 100), receipt(s, 100), refund(s, 100), salesReturn(s, 40, 40)] }),
  []
);
s = creditSale();
check('credit sale: refunded and paid back again with a return', kinds({ allVouchers: [s, receipt(s, 100), refund(s, 100), salesReturn(s, 100, 100)] }), ['cash_twice']);

// --- returns more than sold
s = cashSale();
check('two part returns that add up: nothing', kinds({ allVouchers: [s, salesReturn(s, 50, 50), salesReturn(s, 50, 50)] }), []);
s = cashSale();
check('returned more than sold', kinds({ allVouchers: [s, salesReturn(s, 60, 0), salesReturn(s, 60, 0)] }), ['return_amount', 'return_qty']);
s = cashSale();
check(
  'credit notes without goods do not count as quantity; drafts and cancelled returns count for nothing',
  kinds({
    allVouchers: [
      s,
      salesReturn(s, 100, 100),
      salesReturn(s, 0, 0, { voucherType: 'credit_note', returnStock: false, items: [item(10)] }),
      salesReturn(s, 100, 100, { status: 'cancelled' }),
      salesReturn(s, 100, 100, { status: 'draft' }),
    ],
  }),
  []
);
const oldCopy = cashSale(100, { voucherNumber: 'INV-E', status: 'cancelled', cancelledReason: EDIT_REASON });
const newCopy = cashSale(100, { voucherNumber: 'INV-E' });
check(
  'returns against the old and the edited copy are added together',
  kinds({ allVouchers: [oldCopy, newCopy, salesReturn(oldCopy, 100, 0), salesReturn(newCopy, 100, 0)] }),
  ['return_amount', 'return_qty']
);

// --- edited entry that was never saved again
const gone = (extra: Partial<Voucher> = {}) => cashSale(100, { status: 'cancelled', cancelledReason: EDIT_REASON, ...extra });
let g = gone();
check('edited entry with no new copy', kinds({ allVouchers: [g] }), ['edit_lost']);
g = gone({ voucherNumber: 'A-1' });
check('edited entry with a copy of the same number: nothing', kinds({ allVouchers: [g, cashSale(90, { voucherNumber: 'A-1' })] }), []);
g = gone({ voucherNumber: 'A-2' });
check('copy later cancelled by the person: nothing', kinds({ allVouchers: [g, cashSale(90, { voucherNumber: 'A-2', status: 'cancelled', cancelledReason: 'Mistake' })] }), []);
g = gone({ updatedAt: at(5000) });
check('copy saved under a new number at the same time: nothing', kinds({ allVouchers: [g, cashSale(90, { createdAt: at(5001) })] }), []);
g = gone({ voucherNumber: 'A-3' });
check(
  'copy deleted on purpose (audit history says so): nothing',
  kinds({ allVouchers: [g], auditLogs: [{ action: 'DELETE_SALES', summary: 'Deleted & reversed sales #A-3' } as never] }),
  []
);
check('an edited stock entry may leave no new one', kinds({ allVouchers: [gone({ voucherType: 'journal', voucherNumber: 'STK-1' })] }), []);
check('no saved time: nothing', kinds({ allVouchers: [gone({ updatedAt: undefined })] }), []);
check('a normally cancelled entry: nothing', kinds({ allVouchers: [cashSale(100, { status: 'cancelled', cancelledReason: 'Wrong' })] }), []);

// --- unbalanced ledger lines
const line = (voucherId: string, debit: number, credit: number) => ({ voucherId, voucherNumber: 'J-1', date: '2026-05-02', debit, credit }) as JournalEntry;
check('balanced lines, with their reversal: nothing', kinds({ allJournalEntries: [line('j', 10.1, 0), line('j', 0, 10.1), line('j', 0, 10.1), line('j', 10.1, 0)] }), []);
check('many paisa lines: nothing', kinds({ allJournalEntries: [...Array(30)].map(() => line('j', 0.1, 0)).concat(line('j', 0, 3)) }), []);
check('unbalanced lines', kinds({ allJournalEntries: [line('j', 10, 0), line('j', 0, 9)] }), ['unbalanced']);

// --- settlement figures
check('mark as paid is only a status: nothing', kinds({ allVouchers: [creditSale(100, { status: 'paid' })] }), []);
check('paid more than the total', kinds({ allVouchers: [creditSale(100, { paidAmount: 120, remainingAmount: 0, status: 'paid' })] }), ['paid_over']);
check('paid and due do not add up', kinds({ allVouchers: [creditSale(100, { paidAmount: 40 })] }), ['amounts']);
check('nothing due but still unpaid', kinds({ allVouchers: [creditSale(100, { paidAmount: 100, remainingAmount: 0 })] }), ['status']);
s = creditSale(100, { paidAmount: 60, remainingAmount: 40, status: 'partial' });
check('receipt counted: nothing', kinds({ allVouchers: [s, receipt(s, 60)] }), []);
s = creditSale(100, { paidAmount: 100, remainingAmount: 0, status: 'paid' });
check('receipt larger than the invoice (advance): nothing', kinds({ allVouchers: [s, receipt(s, 150)] }), []);
s = creditSale();
check('receipt saved but the invoice still shows everything due', kinds({ allVouchers: [s, receipt(s, 60)] }), ['receipt_missing']);
s = creditSale();
check(
  'receipt of another party, a bounced cheque or a cancelled receipt: nothing',
  kinds({ allVouchers: [s, receipt(s, 60, { partyAccountId: 'c2' }), receipt(s, 60, { chequeStatus: 'bounced' }), receipt(s, 60, { status: 'cancelled' })] }),
  []
);
s = creditSale();
check('receipt then refunded: nothing', kinds({ allVouchers: [s, receipt(s, 60), refund(s, 60)] }), []);
s = creditSale(100, { paidAmount: 100, remainingAmount: 0, status: 'paid' });
check(
  'advance applied, then refund of a later payment: nothing',
  kinds({ allVouchers: [s], payments: [{ recordType: 'advance_applied', voucherId: s.id, amount: 100 } as PaymentRecord] }),
  []
);

// --- stock
const product = (currentStock: number, extra: Partial<Product> = {}) => ({ id: 'p1', name: 'Tea', openingStock: 10, currentStock, ...extra }) as Product;
const move = (movementType: StockMovement['movementType'], quantity: number, voucherNumber = 'X') =>
  ({ productId: 'p1', movementType, quantity, voucherNumber }) as StockMovement;
const history = [move('in', 10, 'OPENING'), move('sale', 3), move('purchase', 5), move('transfer', 4), move('adjustment', -1), move('damaged', 1)];
check('stock matches its history: nothing', kinds({ products: [product(10)], stockMovements: history }), []);
check('old item with no opening movement: nothing', kinds({ products: [product(7)], stockMovements: [move('sale', 3)] }), []);
check('opening quantity edited later: nothing', kinds({ products: [product(7, { openingStock: 50 })], stockMovements: [move('in', 10, 'OPENING'), move('sale', 3)] }), []);
check('history not loaded: nothing', kinds({ products: [product(99)] }), []);
check('a service: nothing', kinds({ products: [product(0, { category: 'Service', openingStock: 0 })], stockMovements: [move('sale', 3)] }), []);
check('stock differs from its history', kinds({ products: [product(13)], stockMovements: history }), ['stock']);

// --- words
s = cashSale();
const all = run({ allVouchers: [s, refund(s, 100), salesReturn(s, 100, 100)], products: [product(13)], stockMovements: history });
const holes = (t: string) => (t.match(/\{\w+\}/g) || []).sort().join();
for (const code of LANGUAGE_CODES) {
  const words: Record<string, string> | null =
    code === 'en' ? null : code === 'ur' ? URDU : JSON.parse(fs.readFileSync(new URL(`../src/lib/lang/${code}.json`, import.meta.url), 'utf8'));
  if (words) {
    for (const k of DATA_CHECK_TEXT) {
      assert.ok(words[k]?.trim(), `${code} is missing: ${k}`);
      assert.equal(holes(words[k]), holes(k), `${code} has other blanks: ${k}`);
    }
  }
  for (const f of all) {
    const info = dataCheckWords(words).describe(f, String);
    assert.ok(info.title && info.what && info.steps.length);
    assert.doesNotMatch([info.what, ...info.steps].join(' '), /\{\w+\}/);
    if (f.item) assert.ok(info.what.includes(f.item));
  }
}
check('every finding has words in every language, and the voucher number', [all.length, all[0].number], [2, s.voucherNumber]);
check('figures are put into the sentence', dataCheckWords().describe(all[0], String).what.replace(/[\u2068\u2069]/g, ''), '200 was given back on this bill, but only 100 was received on it.');

// --- nothing is changed
const frozen = <T>(x: T): T => {
  if (x && typeof x === 'object') Object.values(x).forEach(frozen);
  return Object.freeze(x);
};
s = cashSale();
assert.doesNotThrow(() =>
  run(frozen({ allVouchers: [s, refund(s, 100), salesReturn(s, 100, 100)], products: [product(13)], stockMovements: [...history], allJournalEntries: [line('j', 1, 0)] }))
);
check('the check does not change what it is given', true, true);

console.log(`${n} passed`);
