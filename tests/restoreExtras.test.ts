import assert from 'node:assert/strict';
import {
  BRANDING_CLOUD_MAX, EXTRA_COLLECTIONS, brandingFromBackup, notRestoredLine, planExtraRecords, restoreLabel, settingsFromBackup,
} from '../src/lib/restoreExtras.ts';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };
const none = new Set<string>();
const vouchers = new Set(['v1', 'v2']);
const ids = (p: { write: { id: string }[] }) => p.write.map((w) => w.id);
const doc = (id: string, data: Record<string, unknown> = {}) => ({ id, data });

check('only missing records are written, with their ids and without old timestamps', () => {
  const p = planExtraRecords('employees', [
    { id: 'e1', name: 'A', createdAt: { seconds: 1 }, updatedAt: { seconds: 2 } },
    { id: 'e2', name: 'B' },
  ], [doc('e2', { name: 'changed since' })], none, none);
  assert.deepEqual(p.write, [{ id: 'e1', data: { id: 'e1', name: 'A' } }]);
  assert.equal(p.alreadyThere, 1);
  assert.deepEqual(p.notRestored, {});
});
check('running it again writes nothing', () => {
  const records = [{ id: 'e1' }, { id: 'e2' }];
  const first = planExtraRecords('employees', records, [], none, none);
  const again = planExtraRecords('employees', records, first.write, none, none);
  assert.equal(again.write.length, 0);
  assert.equal(again.alreadyThere, 2);
});
check('a record listed twice in the file is written once', () => {
  assert.deepEqual(ids(planExtraRecords('employees', [{ id: 'e1' }, { id: 'e1' }], [], none, none)), ['e1']);
});
check('salary payments need their voucher', () => {
  const p = planExtraRecords('salaryPayments', [{ id: 'p1', voucherId: 'v1' }, { id: 'p2', voucherId: 'gone' }, { id: 'p3' }], [], vouchers, none);
  assert.deepEqual(ids(p), ['p1']);
  assert.deepEqual(p.notRestored, { noVoucher: 2 });
});
check('a voucher already recorded in the business is not counted twice', () => {
  const p = planExtraRecords('salaryPayments', [{ id: 'old', voucherId: 'v1' }, { id: 'p2', voucherId: 'v2' }], [doc('new', { voucherId: 'v1' })], vouchers, none);
  assert.deepEqual(ids(p), ['p2']);
  assert.deepEqual(p.notRestored, { duplicatePayment: 1 });
});
check('salary slips: unpaid and paid ones come back, a slip paid by a missing voucher does not', () => {
  const p = planExtraRecords('salarySlips', [
    { id: 'a_2026-01' }, { id: 'b_2026-01', paidVoucherId: '' }, { id: 'c_2026-01', paidVoucherId: 'v1' }, { id: 'd_2026-01', paidVoucherId: 'gone' },
  ], [], vouchers, none);
  assert.deepEqual(ids(p), ['a_2026-01', 'b_2026-01', 'c_2026-01']);
  assert.deepEqual(p.notRestored, { noVoucher: 1 });
});
check('piece work: days need no voucher, payments do', () => {
  const p = planExtraRecords('pieceRecords', [{ id: 'd1', kind: 'day' }, { id: 'p1', kind: 'pay', voucherId: 'v1' }, { id: 'p2', kind: 'pay', voucherId: 'gone' }], [], vouchers, none);
  assert.deepEqual(ids(p), ['d1', 'p1']);
  assert.deepEqual(p.notRestored, { noVoucher: 1 });
});
check('instalment plans need their customer account', () => {
  const p = planExtraRecords('installmentPlans', [{ id: 'q1', partyAccountId: 'acc' }, { id: 'q2', partyAccountId: 'gone' }], [], none, new Set(['acc']));
  assert.deepEqual(ids(p), ['q1']);
  assert.deepEqual(p.notRestored, { noAccount: 1 });
});
check('damaged entries and ids that are not plain ids are refused', () => {
  const p = planExtraRecords('employees', [null, 'x', {}, { id: '' }, { id: 'a/b/c' }, { id: 'x'.repeat(129) }], [], none, none);
  assert.equal(p.write.length, 0);
  assert.deepEqual(p.notRestored, { invalid: 6 });
});
check('older files without these collections give nothing', () => {
  for (const name of EXTRA_COLLECTIONS) assert.deepEqual(planExtraRecords(name, undefined, [], none, none), { write: [], alreadyThere: 0, notRestored: {} });
});
check('settings are written without the extra fields of the file', () => {
  assert.deepEqual(settingsFromBackup('messaging', { id: 'messaging', businessId: 'other', sendAfterSave: true, mode: 'sms', templates: { invoice: 'x' }, updatedAt: {} }),
    { sendAfterSave: true, mode: 'sms', templates: { invoice: 'x' } });
  assert.deepEqual(settingsFromBackup('budgets', { id: 'budgets', limits: { a: 5 }, updatedAt: {} }), { limits: { a: 5 } });
});
check('branding: only items that neither the business nor this device has', () => {
  const p = brandingFromBackup(
    { logo: 'L', logoAt: 5, stamp: 'S', signature: 'G' },
    { signatoryName: 'Ali' },
    { stamp: '' }, // removed by the business
    (field) => field === 'signature',
  );
  assert.deepEqual(p.cloud, { logo: 'L', logoAt: 5, signatory: 'Ali', signatoryAt: 0 });
  assert.deepEqual(p.device, {});
  assert.equal(p.alreadyThere, 2);
});
check('branding: a picture too large to share stays on the device; old files with nothing give nothing', () => {
  const big = 'x'.repeat(BRANDING_CLOUD_MAX + 1);
  const p = brandingFromBackup(undefined, { logo: big, stamp: '', signature: '', signatoryName: '' }, {}, () => false);
  assert.deepEqual(p.cloud, {});
  assert.equal(p.device.logo, big);
  assert.deepEqual(brandingFromBackup(undefined, undefined, {}, () => false), { cloud: {}, device: {}, alreadyThere: 0 });
});
check('names and reasons in English and Urdu', () => {
  assert.equal(restoreLabel('employees', false), 'Staff');
  assert.equal(restoreLabel('employees', true), 'ملازمین');
  assert.equal(restoreLabel('vouchers', true), 'vouchers');
  assert.equal(notRestoredLine({ name: 'salaryPayments', reason: 'noVoucher', count: 2 }, false), 'Salary payments: 2 — their payment voucher was not restored');
  assert.ok(notRestoredLine({ name: 'branding', reason: 'noPermission', count: 1 }, true).includes('اجازت'));
});
console.log(n + ' checks passed');
