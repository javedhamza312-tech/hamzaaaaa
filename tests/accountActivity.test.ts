import assert from 'node:assert/strict';
import { accountVouchers, financialYearLabel, isUnpaid, matchesVoucher, whatsAppUrl } from '../src/lib/accountActivity';
import type { AccountWithBalance, JournalEntry, Voucher } from '../src/types/accounting';

const voucher = (id: string, extra: Partial<Voucher>) =>
  ({
    id,
    voucherNumber: id,
    voucherType: 'sales',
    date: '2026-08-01',
    status: 'issued',
    grandTotal: 900,
    paidAmount: 0,
    remainingAmount: 900,
    items: [],
    ...extra,
  }) as Voucher;
const entry = (voucherId: string, accountId: string) => ({ voucherId, accountId }) as JournalEntry;

const vouchers = [
  // a credit sale names the default cash account but no money moved
  voucher('INV1', { partyAccountId: 'ali', paymentAccountId: 'cash', date: '2026-07-01' }),
  voucher('REC1', { voucherType: 'receipt', partyAccountId: 'ali', paymentAccountId: 'cash', date: '2026-09-01' }),
  voucher('JV1', { voucherType: 'journal', date: '2026-06-30' }),
  voucher('DR1', { status: 'draft', isDraft: true, paymentAccountId: 'cash' }),
];
const entries = [entry('INV1', 'ali'), entry('REC1', 'cash'), entry('REC1', 'ali'), entry('JV1', 'cash')];
const ids = (account: string) => accountVouchers(account, vouchers, entries).map((v) => v.id);

assert.deepEqual(ids('ali'), ['REC1', 'INV1']);
assert.deepEqual(ids('cash'), ['REC1', 'DR1', 'JV1']);
assert.deepEqual(ids('nobody'), []);

assert.equal(financialYearLabel('2026-06-30', '2026-07-01'), '2025-2026');
assert.equal(financialYearLabel('2026-07-01', '2026-07-01'), '2026-2027');
assert.equal(financialYearLabel('2026-03-01', undefined), '2025-2026');
assert.equal(financialYearLabel('2026-03-01', '2026-01-01'), '2026');

assert.equal(isUnpaid(vouchers[0]), true);
assert.equal(isUnpaid(vouchers[1]), false);
assert.equal(isUnpaid(voucher('X', { status: 'cancelled' })), false);

const item = voucher('INV9', { partyName: 'Ali', items: [{ name: 'Prayer Mat' }] as Voucher['items'] });
assert.equal(matchesVoucher(item, 'prayer'), true);
assert.equal(matchesVoucher(item, '01-08-2026'), true);
assert.equal(matchesVoucher(item, 'cotton'), false);

assert.ok(whatsAppUrl({ phone: '0300-1234567' } as AccountWithBalance, 'Hi').startsWith('https://wa.me/923001234567?'));
assert.ok(whatsAppUrl({} as AccountWithBalance, 'Hi').startsWith('https://wa.me/?'));

console.log('accountActivity: all checks passed');
