import assert from 'node:assert/strict';
import { formatCurrency, formatNumber } from '../src/lib/accountingEngine.ts';
import { setDisplayFormat } from '../src/lib/displayFormat.ts';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };

check('default: 2 decimals and the currency code, exactly as before', () => {
  setDisplayFormat(null);
  assert.equal(formatCurrency(1234567.5, 'PKR'), 'PKR 1,234,567.50');
  assert.equal(formatCurrency(-0.5, 'PKR'), '-PKR 0.50');
  assert.equal(formatNumber(1000), '1,000.00');
  assert.equal(formatNumber(2.5), '2.50');
});
check('0 decimals rounds what is shown, and a tiny negative never reads "-0"', () => {
  setDisplayFormat({ decimals: 0, symbol: '', currency: 'PKR' });
  assert.equal(formatCurrency(1234567.5, 'PKR'), 'PKR 1,234,568');
  assert.equal(formatCurrency(1999.4, 'PKR'), 'PKR 1,999');
  assert.equal(formatCurrency(-0.2, 'PKR'), 'PKR 0');
  assert.equal(formatCurrency(-250, 'PKR'), '-PKR 250');
});
check('1 decimal', () => {
  setDisplayFormat({ decimals: 1, symbol: '', currency: 'PKR' });
  assert.equal(formatCurrency(10.25, 'PKR'), 'PKR 10.3');
});
check('plain numbers (amount or quantity) never lose a real fraction', () => {
  for (const decimals of [0, 1] as const) {
    setDisplayFormat({ decimals, symbol: '', currency: 'PKR' });
    assert.equal(formatNumber(1000), '1,000');
    assert.equal(formatNumber(2.5), '2.5');
    assert.equal(formatNumber(2.25), '2.25');
  }
});
check('the symbol replaces the code for the business currency only', () => {
  setDisplayFormat({ decimals: 2, symbol: 'Rs', currency: 'PKR' });
  assert.equal(formatCurrency(500, 'PKR'), 'Rs 500.00');
  assert.equal(formatCurrency(500, 'pkr'), 'Rs 500.00');
  assert.equal(formatCurrency(500, 'USD'), 'USD 500.00');
});
check('the symbol is ignored when the business currency is not known, and is capped at 6 characters', () => {
  setDisplayFormat({ decimals: 2, symbol: 'Rs', currency: '' });
  assert.equal(formatCurrency(5, 'PKR'), 'PKR 5.00');
  setDisplayFormat({ decimals: 2, symbol: 'ABCDEFGHI', currency: 'PKR' });
  assert.equal(formatCurrency(5, 'PKR'), 'ABCDEF 5.00');
});
check('bad values fall back to 2 decimals', () => {
  setDisplayFormat({ decimals: 7 as unknown as 2, symbol: '', currency: 'PKR' });
  assert.equal(formatCurrency(1.234, 'PKR'), 'PKR 1.23');
});
setDisplayFormat(null);
console.log(`${n} passed`);
