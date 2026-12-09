// Marking an invoice overdue (changing only its due date): people who record payments may; viewers and strangers may not;
// the date must be a real date; nothing else about the invoice can be changed in the same write.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-duedate',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_d', C = 'cashier_d', V = 'viewer_d', X = 'stranger_d', B = 'biz_d';
const base = `businesses/${B}`;
const voucher = (id) => ({ id, userId: O, businessId: B, voucherType: 'sales', voucherNumber: id, date: '2026-12-01', dueDate: '2026-12-30', grandTotal: 100, paidAmount: 0, remainingAmount: 100, status: 'unpaid', createdAt: new Date(), updatedAt: new Date() });
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, base), { businessId: B, ownerId: O, userId: O, businessName: 'D', currency: 'PKR', language: 'en', initialized: true, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
  for (const [uid, role, perms] of [[C, 'Cashier', { viewInvoices: true, recordPayments: true }], [V, 'Viewer', { viewInvoices: true }]]) {
    await setDoc(doc(db, `${base}/members/${uid}`), { uid, userId: uid, businessId: B, role, status: 'active', permissions: perms });
  }
  for (const id of ['v1', 'v2', 'v3', 'v4']) await setDoc(doc(db, `${base}/vouchers/${id}`), voucher(id));
});
const db = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore();
const ref = (uid, id) => doc(db(uid), `${base}/vouchers/${id}`);
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('the owner marks an invoice overdue (due date in the past)', () => assertSucceeds(updateDoc(ref(O, 'v1'), { dueDate: '2026-12-08', updatedAt: serverTimestamp() })));
await t('the owner moves the due date forward again', () => assertSucceeds(updateDoc(ref(O, 'v1'), { dueDate: '2027-01-15', updatedAt: serverTimestamp() })));
await t('a cashier (records payments) marks an invoice overdue', () => assertSucceeds(updateDoc(ref(C, 'v2'), { dueDate: '2026-12-08', updatedAt: serverTimestamp() })));
await t('a viewer cannot change the due date', () => assertFails(updateDoc(ref(V, 'v3'), { dueDate: '2026-12-08', updatedAt: serverTimestamp() })));
await t('a stranger cannot change the due date', () => assertFails(updateDoc(ref(X, 'v3'), { dueDate: '2026-12-08', updatedAt: serverTimestamp() })));
await t('a cashier cannot change the amount together with the date', () => assertFails(updateDoc(ref(C, 'v4'), { dueDate: '2026-12-08', grandTotal: 1, updatedAt: serverTimestamp() })));
await t('a cashier cannot change the customer together with the date', () => assertFails(updateDoc(ref(C, 'v4'), { dueDate: '2026-12-08', partyName: 'Someone else', updatedAt: serverTimestamp() })));
await env.cleanup();
console.log(`All ${n} due-date checks passed.`);
