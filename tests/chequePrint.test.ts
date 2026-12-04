/**
 * Cheque printing text.
 * Run: npx tsx tests/chequePrint.test.ts
 */
import assert from 'node:assert/strict';
import { buildChequePdf, chequeDateDigits, chequeFigures, chequeWords } from '../src/lib/chequePrint';

assert.equal(chequeWords(1500, 'PKR'), 'One Thousand Five Hundred Only');
assert.equal(chequeWords(10.5, 'PKR'), 'Ten and Fifty Paisa Only');
assert.equal(chequeDateDigits('2026-12-04'), '04122026');
assert.equal(chequeFigures(1234567.5), '1,234,567.50/-');

const good = { payee: 'Ali Traders', amount: 1500, date: '2026-12-04', currency: 'PKR', accountPayeeOnly: true };
assert.equal(buildChequePdf(good).getNumberOfPages(), 1);
assert.ok(buildChequePdf({ ...good, amount: 987654321.65 }));
assert.throws(() => buildChequePdf({ ...good, amount: 987654321987.65 }), /too long/);
assert.throws(() => buildChequePdf({ ...good, payee: '  ' }), /name/);
assert.throws(() => buildChequePdf({ ...good, payee: 'علی' }), /English/);
assert.throws(() => buildChequePdf({ ...good, amount: 0 }), /amount/);
assert.throws(() => buildChequePdf({ ...good, date: '' }), /date/);

console.log('cheque printing: all tests passed');
