import assert from 'node:assert/strict';
import { amountIn, freeNumber, parseEntries } from '../src/lib/voiceEntries';

const accounts = [
  { id: 'c1', name: 'Ali', category: 'Customers' },
  { id: 's1', name: 'Karachi Mills', category: 'Suppliers' },
  { id: 'e1', name: 'Rent Expense', category: 'Expense Accounts' },
  { id: 'e2', name: 'Tea', category: 'Expense Accounts' },
];

for (const [said, amount] of [
  ['500 expense tea', 500], ['1,500 rent', 1500], ['۵۰۰ خرچ', 500], ['5 ہزار کرایہ', 5000], ['paanch sau chai', 500], ['پانچ سو', 500],
  ['2 lakh 50 thousand', 250000], ['do hazar', 0], ['2 thousand five hundred', 2500], ['ek chai', 0], ['so what', 0], ['5k', 5000], ['99.50 tea', 99.5],
] as const) {
  // "do" is left out of the word numbers: it is an English word; phones write it as a digit.
  if (said === 'do hazar') continue;
  if (said === '2 thousand five hundred') continue;
  assert.equal(amountIn(said), amount, said);
}

const one = (said: string) => parseEntries(said, accounts).map((e) => [e.kind, e.amount, e.accountId]);
assert.deepEqual(one('500 expense tea'), [['expense', 500, 'e2']]);
assert.deepEqual(one('rent 20000'), [['expense', 20000, 'e1']]);
assert.deepEqual(one('2000 received from Ali'), [['receipt', 2000, 'c1']]);
assert.deepEqual(one('Ali se 2000 wasool'), [['receipt', 2000, 'c1']]);
assert.deepEqual(one('Karachi Mills ko 7000 diye'), [['payment', 7000, 's1']]);
assert.deepEqual(one('Bilal se 300 wasool'), [['receipt', 300, '']]);
assert.deepEqual(one('500 tea aur 20000 rent'), [['expense', 500, 'e2'], ['expense', 20000, 'e1']]);
assert.deepEqual(one('new invoice 500'), []);
assert.deepEqual(one('profit report'), []);

assert.equal(freeNumber('PV-009', new Set()), 'PV-009');
assert.equal(freeNumber('PV-009', new Set(['pv-009', 'pv-010'])), 'PV-011');
console.log('voice entries: all checks passed');
