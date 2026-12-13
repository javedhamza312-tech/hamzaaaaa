/**
 * Backup then Restore of instalment plans, staff, salary, piece work and settings, using the app's own code against
 * the Firestore emulator with the security rules. Never touches the real project. Run from tests/firestore-rules
 * (needs Java):
 *   npx -y firebase-tools@14 emulators:exec --only firestore --project demo-restore "cd ../.. && node node_modules/tsx/dist/cli.mjs tests/restoreExtras.emulator.test.ts"
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';

const stub = (source: string) => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true });
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)lib\/firebase(\.ts)?$/.test(specifier))
      return stub(`
        export let db = globalThis.__dbs.owner;
        globalThis.__use = (who) => { db = globalThis.__dbs[who]; };
        export const functions = {};
      `);
    return next(specifier, context);
  },
});
// The device's own storage (logo and so on).
const stored = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k),
};
(globalThis as any).window = { dispatchEvent: () => true };

const { initializeApp, deleteApp } = await import('firebase/app');
const fire = await import('firebase/firestore');
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8089').split(':');
if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(host)) throw new Error('This test only runs against a local emulator.');
const projectId = process.env.PROJECT_ID || 'demo-restore';
const loaded = await fetch(`http://${host}:${port}/emulator/v1/projects/${projectId}:securityRules`, {
  method: 'PUT',
  body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') }] } }),
});
if (!loaded.ok) throw new Error('The rules did not load: ' + (await loaded.text()));

const apps: ReturnType<typeof initializeApp>[] = [];
const client = (name: string, mockUserToken: any) => {
  const app = initializeApp({ projectId, apiKey: 'demo', appId: name }, name);
  apps.push(app);
  const db = fire.getFirestore(app);
  fire.connectFirestoreEmulator(db, host, Number(port), { mockUserToken });
  return db;
};
const run = Math.random().toString(36).slice(2, 7);
const uids = { owner: `own${run}`, limited: `lim${run}` };
const admin = client('admin', 'owner');
const signIn = (uid: string) => client(`${uid}-app`, { sub: uid, user_id: uid, email: `${uid}@t.dev`, email_verified: true });
(globalThis as any).__dbs = { owner: signIn(uids.owner), limited: signIn(uids.limited) };

const { exportFullBusinessBackupJson, restoreBusinessFromBackupJson } = await import('../src/services/migrationService.ts');
const use = (who: 'owner' | 'limited') => (globalThis as any).__use(who);
const user = (who: 'owner' | 'limited') => ({ uid: uids[who], email: `${uids[who]}@t.dev` }) as any;

const biz = uids.owner;
const other = `biz_other${run}`;
const at = (b: string, col: string, id: string) => fire.doc(admin, 'businesses', b, col, id);
const read = async (col: string, id: string) => (await fire.getDoc(at(biz, col, id))).data();
const count = async (b: string, col: string) => (await fire.getDocs(fire.collection(admin, 'businesses', b, col))).size;
const now = new Date();
const stamp = { userId: uids.owner, businessId: biz, createdAt: now, updatedAt: now };

for (const id of [biz, other]) {
  await fire.setDoc(fire.doc(admin, 'businesses', id), {
    businessId: id, ownerId: uids.owner, userId: uids.owner, businessName: 'Test', currency: 'PKR', language: 'en', initialized: true,
    migrationVersion: 2, createdAt: now, updatedAt: now,
  });
}
const put = (col: string, id: string, data: Record<string, unknown>) => fire.setDoc(at(biz, col, id), { id, ...stamp, ...data });
const voucher = (id: string) => put('vouchers', id, {
  voucherType: 'payment', voucherNumber: id, date: '2026-04-01', grandTotal: 100, paidAmount: 100, remainingAmount: 0, status: 'posted',
});
await put('accounts', 'cust1', { name: 'Customer', category: 'Customers', openingBalance: 0, openingType: 'Dr', isSystem: false });
await voucher('v1');
await voucher('v2');
await voucher('v3');
await put('employees', 'emp1', { name: 'Ali', monthlySalary: 30000, status: 'active' });
const slip = { employeeId: 'emp1', employeeName: 'Ali', month: '2026-04', basic: 30000, additions: 0, absentDays: 0, otherDeductions: 0, net: 30000 };
await put('salarySlips', 'emp1_2026-04', { ...slip, paidVoucherId: 'v1', paidDate: '2026-04-30' });
const pay = { employeeId: 'emp1', employeeName: 'Ali', month: '2026-04', date: '2026-04-07', amount: 100, kind: 'weekly' };
await put('salaryPayments', 'pay1', { ...pay, voucherId: 'v2' });
await put('salaryPayments', 'pay2', { ...pay, voucherId: 'v3' });
await put('pieceRecords', 'day1', { kind: 'day', date: '2026-04-06', weekStart: '2026-04-06', pieces: 10, rate: 5 });
await put('pieceRecords', 'ppay1', { kind: 'pay', date: '2026-04-08', weekStart: '2026-04-06', amount: 50, voucherId: 'v1' });
await put('installmentPlans', 'plan1', {
  partyAccountId: 'cust1', partyName: 'Customer', title: 'Fridge', totalAmount: 100, startDate: '2026-04-01',
  installments: [{ dueDate: '2026-05-01', amount: 100 }], status: 'active',
});
await fire.setDoc(at(biz, 'preferences', 'messaging'), { businessId: biz, sendAfterSave: true, mode: 'sms', templates: { invoice: 'Hi' }, updatedAt: now });
await fire.setDoc(at(biz, 'preferences', 'budgets'), { businessId: biz, limits: { cust1: 5 }, updatedAt: now });
await fire.setDoc(at(biz, 'preferences', 'branding'), { businessId: biz, logo: 'data:logo', logoAt: 7, updatedAt: now });

use('owner');
const { jsonString } = await exportFullBusinessBackupJson(user('owner'), biz);
// v3 is not in the file, so pay2 has no voucher to come back to.
const file = JSON.parse(jsonString);
file.collections.vouchers = file.collections.vouchers.filter((v: any) => v.id !== 'v3');
const backup = JSON.stringify(file);

const lost: [string, string][] = [
  ['vouchers', 'v1'], ['vouchers', 'v2'], ['vouchers', 'v3'], ['employees', 'emp1'], ['salarySlips', 'emp1_2026-04'],
  ['salaryPayments', 'pay1'], ['salaryPayments', 'pay2'], ['pieceRecords', 'day1'], ['pieceRecords', 'ppay1'], ['installmentPlans', 'plan1'],
  ['preferences', 'messaging'], ['preferences', 'budgets'], ['preferences', 'branding'],
];
const wipe = async () => { for (const [col, id] of lost) await fire.deleteDoc(at(biz, col, id)); };

try {
  // A role that may restore the books' settings but neither staff nor bills.
  await wipe();
  await fire.setDoc(at(biz, 'members', uids.limited), {
    uid: uids.limited, userId: uids.limited, businessId: biz, role: 'Custom Role', status: 'active',
    permissions: { manageBusiness: true, exportBackup: true },
  });
  for (const id of ['v1', 'v2']) await voucher(id);
  use('limited');
  const limited = await restoreBusinessFromBackupJson(user('limited'), biz, backup);
  for (const name of ['employees', 'salarySlips', 'salaryPayments', 'pieceRecords', 'installmentPlans'])
    assert.ok(limited.notRestored.some((x) => x.name === name && x.reason === 'noPermission'), `${name}: ${JSON.stringify(limited.notRestored)}`);
  assert.equal(limited.countsByCollection.messageSettings, 1);
  assert.equal(limited.countsByCollection.budgets, 1);
  assert.equal(limited.countsByCollection.branding, 1);
  assert.equal(await count(biz, 'employees'), 0);
  console.log('PASS a role without permission is told what was left out');

  await wipe();
  stored.clear();
  use('owner');
  const first = await restoreBusinessFromBackupJson(user('owner'), biz, backup);
  assert.deepEqual(first.notRestored, [{ name: 'salaryPayments', reason: 'noVoucher', count: 1 }], JSON.stringify(first.notRestored));
  for (const [name, n] of [['installmentPlans', 1], ['employees', 1], ['salarySlips', 1], ['salaryPayments', 1], ['pieceRecords', 2], ['messageSettings', 1], ['budgets', 1], ['branding', 1], ['vouchers', 2]] as const)
    assert.equal(first.countsByCollection[name], n, `${name}: ${JSON.stringify(first.countsByCollection)}`);
  assert.equal((await read('salarySlips', 'emp1_2026-04'))?.paidVoucherId, 'v1');
  assert.equal((await read('salaryPayments', 'pay1'))?.voucherId, 'v2');
  assert.equal(await read('salaryPayments', 'pay2'), undefined);
  assert.equal((await read('preferences', 'messaging'))?.mode, 'sms');
  assert.equal((await read('preferences', 'branding'))?.logo, 'data:logo');
  assert.equal(stored.get(`hisabpro_biz_logo_${biz}`), 'data:logo');
  console.log('PASS the owner gets everything back with its voucher links');

  await fire.updateDoc(at(biz, 'employees', 'emp1'), { monthlySalary: 45000 });
  await fire.updateDoc(at(biz, 'preferences', 'budgets'), { limits: { cust1: 9 } });
  const again = await restoreBusinessFromBackupJson(user('owner'), biz, backup);
  assert.equal(again.restoredCount, 0, JSON.stringify(again));
  assert.equal((await read('employees', 'emp1'))?.monthlySalary, 45000);
  assert.deepEqual((await read('preferences', 'budgets'))?.limits, { cust1: 9 });
  console.log('PASS running it again changes nothing and keeps later edits');

  const old = JSON.parse(backup);
  for (const name of ['installmentPlans', 'employees', 'salaryPayments', 'salarySlips', 'pieceRecords', 'preferences']) delete old.collections[name];
  delete old.deviceBranding;
  const oldResult = await restoreBusinessFromBackupJson(user('owner'), biz, JSON.stringify(old));
  assert.deepEqual([oldResult.restoredCount, oldResult.notRestored], [0, []]);
  console.log('PASS an older file without these still restores');

  for (const col of ['employees', 'salaryPayments', 'salarySlips', 'pieceRecords', 'installmentPlans', 'preferences'])
    assert.equal(await count(other, col), 0, col);
  console.log('PASS nothing was written to another business');
} finally {
  for (const app of apps) await deleteApp(app).catch(() => undefined);
}
process.exit(0);
