// A closed financial year: entries dated inside it cannot be added or removed, even by the owner.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, writeBatch, deleteDoc, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-closed',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_c', B = 'biz_c', OLD = '2026-06-01', NEW = '2026-07-01';
const base = `businesses/${B}`;
const voucher = (id, date, status = 'posted') => ({ id, userId: O, businessId: B, voucherType: 'journal', voucherNumber: id, date, grandTotal: 10, paidAmount: 0, remainingAmount: 0, status, createdAt: new Date(), updatedAt: new Date() });
const entry = (id, voucherId, date) => ({ id, userId: O, businessId: B, voucherId, voucherNumber: voucherId, voucherType: 'journal', date, accountId: 'acc_cash', accountName: 'Cash', accountCategory: 'Cash-in-hand', debit: 10, credit: 0, createdAt: serverTimestamp() });
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, base), { businessId: B, ownerId: O, userId: O, businessName: 'C', currency: 'PKR', language: 'en', initialized: true, closedThroughDate: '2026-06-30', createdAt: new Date(), updatedAt: new Date() });
  for (const [id, date, status] of [['v_old', OLD], ['v_new', NEW], ['v_draft', OLD, 'draft']]) await setDoc(doc(db, `${base}/vouchers/${id}`), voucher(id, date, status));
  await setDoc(doc(db, `${base}/journalEntries/j_old`), { ...entry('j_old', 'v_old', OLD), createdAt: new Date() });
  await setDoc(doc(db, `${base}/journalEntries/j_new`), { ...entry('j_new', 'v_new', NEW), createdAt: new Date() });
});
const db = env.authenticatedContext(O, { email: 'o@t.dev', email_verified: true }).firestore();
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };
await t('an entry dated inside the closed year cannot be added', () =>
  assertFails(setDoc(doc(db, `${base}/journalEntries/j_a`), entry('j_a', 'v_old', OLD))));
await t('an entry dated on the closing date cannot be added', () =>
  assertFails(setDoc(doc(db, `${base}/journalEntries/j_b`), entry('j_b', 'v_old', '2026-06-30'))));
await t('an entry after the closed year can be added', () =>
  assertSucceeds(setDoc(doc(db, `${base}/journalEntries/j_c`), entry('j_c', 'v_new', NEW))));
await t('a closed entry cannot be deleted', () => assertFails(deleteDoc(doc(db, `${base}/journalEntries/j_old`))));
await t('a closed voucher cannot be deleted', () => assertFails(deleteDoc(doc(db, `${base}/vouchers/v_old`))));
await t('a draft with an old date can still be deleted', () => assertSucceeds(deleteDoc(doc(db, `${base}/vouchers/v_draft`))));
await t('an open voucher and its entry can be deleted', () => {
  const b = writeBatch(db);
  b.delete(doc(db, `${base}/journalEntries/j_new`));
  b.delete(doc(db, `${base}/vouchers/v_new`));
  return assertSucceeds(b.commit());
});
await t('after reopening the books (reset) the old records can be deleted', async () => {
  await assertSucceeds(updateDoc(doc(db, base), { closedThroughDate: '', updatedAt: serverTimestamp() }));
  await assertSucceeds(deleteDoc(doc(db, `${base}/journalEntries/j_old`)));
  await assertSucceeds(deleteDoc(doc(db, `${base}/vouchers/v_old`)));
});
await env.cleanup();
console.log(`All ${n} closed-period checks passed.`);
