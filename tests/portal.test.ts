import assert from 'node:assert/strict';
import { buildPortalSnapshot, isPortalToken, MAX_PORTAL_ROWS, newPortalToken, portalEntryLabel, portalIsConsistent, portalRunningRows } from '../src/lib/portal.ts';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };

const account = { id: 'ali', name: 'Ali Traders', openingBalance: 1000, openingType: 'Dr' } as never;
const business = { businessName: 'Hamza Store', phone: '0300 1112222', currency: 'PKR', language: 'en' } as never;
const je = (id: string, voucherId: string, voucherType: string, voucherNumber: string, date: string, debit: number, credit: number, accountId = 'ali', narration = 'PRIVATE note') =>
  ({ id, voucherId, voucherType, voucherNumber, date, debit, credit, accountId, narration }) as never;
const v = (id: string, status = 'posted') => ({ id, status }) as never;

const entries = [
  je('1', 'v1', 'sales', 'INV-1', '2026-01-05', 500, 0),
  je('2', 'v2', 'receipt', 'REC-1', '2026-01-09', 0, 300),
  je('3', 'v3', 'sales', 'INV-2', '2026-01-10', 700, 0),
  je('3r', 'v3', 'sales', 'INV-2', '2026-01-11', 0, 700), // reversal of the cancelled v3
  je('x', 'vx', 'sales', 'INV-9', '2026-01-12', 99999, 0, 'someone-else'),
];
const vouchers = [v('v1'), v('v2'), v('v3', 'cancelled'), v('vx')];

check('statement: opening, entries in order, closing = the ledger balance', () => {
  const s = buildPortalSnapshot({ account, business, journalEntries: entries, vouchers, plans: [], today: '2026-02-01' });
  assert.equal(s.openingBalance, 1000);
  assert.deepEqual(s.rows.map((r) => r.v), ['Sales invoice INV-1', 'Receipt REC-1']);
  assert.equal(s.closingBalance, 1200);
  assert.equal(portalIsConsistent(s), true);
  assert.deepEqual(portalRunningRows(s).map((r) => r.balance), [1500, 1200]);
});
check('a cancelled voucher and its reversal are both left out (they cancel out)', () => {
  const s = buildPortalSnapshot({ account, business, journalEntries: entries, vouchers, plans: [], today: '2026-02-01' });
  assert.ok(!s.rows.some((r) => r.v.includes('INV-2')));
});
check('nothing of another customer, and no private narration, is copied', () => {
  const s = buildPortalSnapshot({ account, business, journalEntries: entries, vouchers, plans: [], today: '2026-02-01' });
  const text = JSON.stringify(s);
  assert.ok(!text.includes('PRIVATE'));
  assert.ok(!text.includes('someone-else'));
  assert.ok(!text.includes('99999'));
  assert.deepEqual(Object.keys(s).sort(), ['asOf', 'businessName', 'businessPhone', 'closingBalance', 'currency', 'customerName', 'language', 'openingBalance', 'plans', 'rows', 'truncated']);
});
check('a customer who is in credit has a negative balance', () => {
  const s = buildPortalSnapshot({ account: { ...(account as object), openingType: 'Cr', openingBalance: 200 } as never, business, journalEntries: [], vouchers: [], plans: [], today: '2026-02-01' });
  assert.equal(s.openingBalance, -200);
  assert.equal(s.closingBalance, -200);
});
check('pennies stay exact', () => {
  const s = buildPortalSnapshot({ account: { ...(account as object), openingBalance: 0 } as never, business, journalEntries: [je('a', 'v1', 'sales', 'I', '2026-01-01', 0.1, 0), je('b', 'v1', 'sales', 'I', '2026-01-02', 0.2, 0)], vouchers: [v('v1')], plans: [], today: '2026-02-01' });
  assert.equal(s.closingBalance, 0.3);
});
check('over the row limit the older rows fold into the opening balance and the maths still holds', () => {
  const many = Array.from({ length: MAX_PORTAL_ROWS + 25 }, (_, i) => je('e' + i, 'v1', 'sales', 'INV-' + i, `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, 10, 0));
  const s = buildPortalSnapshot({ account, business, journalEntries: many, vouchers: [v('v1')], plans: [], today: '2026-02-01' });
  assert.equal(s.rows.length, MAX_PORTAL_ROWS);
  assert.equal(s.truncated, true);
  assert.equal(s.closingBalance, 1000 + 10 * (MAX_PORTAL_ROWS + 25));
  assert.equal(portalIsConsistent(s), true);
});
check('a tampered snapshot is noticed', () => {
  const s = buildPortalSnapshot({ account, business, journalEntries: entries, vouchers, plans: [], today: '2026-02-01' });
  assert.equal(portalIsConsistent({ ...s, closingBalance: 5 }), false);
});
check('active plans of this customer only, with what has been paid', () => {
  const plans = [
    { id: 'p1', partyAccountId: 'ali', status: 'active', title: 'Fridge', totalAmount: 200, startDate: '2026-01-01', installments: [{ dueDate: '2026-02-01', amount: 100 }, { dueDate: '2026-03-01', amount: 100 }] },
    { id: 'p2', partyAccountId: 'other', status: 'active', title: 'Secret', totalAmount: 50, startDate: '2026-01-01', installments: [{ dueDate: '2026-02-01', amount: 50 }] },
    { id: 'p3', partyAccountId: 'ali', status: 'closed', title: 'Old', totalAmount: 50, startDate: '2026-01-01', installments: [{ dueDate: '2026-02-01', amount: 50 }] },
  ] as never[];
  const recv = [{ voucherType: 'receipt', partyAccountId: 'ali', status: 'posted', date: '2026-01-20', grandTotal: 130 }] as never[];
  const s = buildPortalSnapshot({ account, business, journalEntries: [], vouchers: recv, plans, today: '2026-02-15' });
  assert.equal(s.plans.length, 1);
  assert.equal(s.plans[0].title, 'Fridge');
  assert.deepEqual(s.plans[0].lines, [{ dueDate: '2026-02-01', amount: 100, paid: 100 }, { dueDate: '2026-03-01', amount: 100, paid: 30 }]);
});
check('entry labels never carry free text', () => {
  assert.equal(portalEntryLabel('receipt', 'REC-0003'), 'Receipt REC-0003');
  assert.equal(portalEntryLabel('mystery', ''), 'Entry');
});
check('tokens are 32 random base-62 characters and never repeat', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const t = newPortalToken();
    assert.ok(isPortalToken(t));
    seen.add(t);
  }
  assert.equal(seen.size, 2000);
  assert.equal(isPortalToken('short'), false);
  assert.equal(isPortalToken('a'.repeat(31) + '/'), false);
});
check('token generation never uses a biased byte', () => {
  const t = newPortalToken(() => new Uint8Array(48).fill(255).fill(0, 0, 40)); // 40 usable zero bytes, rest rejected
  assert.equal(t, '0'.repeat(32));
});
console.log(n + ' checks passed');
