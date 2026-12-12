// generateDueRecurringExpenses(): a PENDING occurrence with a deterministic id and REC: reference
// must be accepted for users with manageExpenses, rejected for others, and not re-creatable.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, writeBatch, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-expense',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_e', CS = 'cashier_e', SP = 'sales_e', B = 'biz_e';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', B), { businessId: B, ownerId: O, userId: O, businessName: 'E', currency: 'PKR', language: 'en', initialized: true });
  await setDoc(doc(db, `businesses/${B}/members/${CS}`), { uid: CS, userId: CS, businessId: B, role: 'Cashier', status: 'active', permissions: { createInvoices: true, recordPayments: true, manageExpenses: true } });
  await setDoc(doc(db, `businesses/${B}/members/${SP}`), { uid: SP, userId: SP, businessId: B, role: 'Salesperson', status: 'active', permissions: { createInvoices: true } });
});
const c = (u) => env.authenticatedContext(u, { email: `${u}@t.dev`, email_verified: true }).firestore();
const occurrence = (uid, id) => ({
  id, userId: uid, businessId: B, voucherId: '', voucherNumber: '',
  expenseAccountId: 'acc_rent', expenseAccountName: 'Rent', paymentAccountId: 'sys_cash_main', paymentAccountName: 'Cash-in-Hand',
  category: 'Rent', date: '2026-11-30', amount: 25000, vendorName: 'Landlord', department: '', employeeName: '',
  status: 'pending', isRecurring: false, reference: 'REC:exp_template_123', receiptUrl: '',
  notes: 'Recurring monthly expense (from 2026-08-31)', createdBy: uid,
  createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
});
const write = (db, uid, id) => {
  const b = writeBatch(db);
  b.set(doc(db, `businesses/${B}/expenses/${id}`), occurrence(uid, id));
  b.set(doc(db, `businesses/${B}/auditLogs/log_${id}`), { id: `log_${id}`, userId: uid, businessId: B, action: 'RECORD_EXPENSE', entityType: 'Expense', entityId: id, summary: 'Recurring', createdAt: serverTimestamp() });
  return b.commit();
};
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };
await t('cashier (manageExpenses) creates a pending recurring occurrence', () => assertSucceeds(write(c(CS), CS, 'expr_exp_template_123_20261130')));
await t('owner creates another occurrence', () => assertSucceeds(write(c(O), O, 'expr_exp_template_123_20261231')));
await t('salesperson (no manageExpenses) is rejected', () => assertFails(write(c(SP), SP, 'expr_exp_template_123_20270131')));
await t('re-creating an existing occurrence is rejected (no silent duplicate/overwrite)', () => assertFails(write(c(CS), CS, 'expr_exp_template_123_20261130')));
await env.cleanup();
console.log(`All ${n} recurring expense checks passed.`);
