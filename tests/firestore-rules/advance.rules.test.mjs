// applyPartyCreditToInvoice(): voucher paid/remaining update + `advance_applied` allocation
// record + audit log in one transaction, as a cashier (recordPayments).
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, writeBatch, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-advance',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_a2', CS = 'cashier_a2', B = 'biz_a2';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', B), { businessId: B, ownerId: O, userId: O, businessName: 'A', currency: 'PKR', language: 'en', initialized: true });
  await setDoc(doc(db, `businesses/${B}/members/${CS}`), { uid: CS, userId: CS, businessId: B, role: 'Cashier', status: 'active', permissions: { createInvoices: true, recordPayments: true } });
  await setDoc(doc(db, `businesses/${B}/vouchers/v_bill`), { id: 'v_bill', userId: O, businessId: B, voucherType: 'purchase', voucherNumber: 'PUR-1', date: '2026-11-29', partyAccountId: 'acc_sup', grandTotal: 500, paidAmount: 0, remainingAmount: 500, status: 'unpaid', workflowStatus: 'issued', createdAt: new Date('2026-11-01'), updatedAt: new Date('2026-11-01') });
});
const c = (u) => env.authenticatedContext(u, { email: `${u}@t.dev`, email_verified: true }).firestore();
const allocation = (uid, voucherId) => ({
  id: `pmt_${uid}`, userId: uid, businessId: B, voucherId, linkedVoucherId: voucherId, voucherNumber: 'PUR-1',
  partyAccountId: 'acc_sup', partyName: 'Supplier', date: '2026-11-29', amount: 100, paymentMethod: 'Other',
  paymentAccountId: '', paymentAccountName: 'Advance / credit applied', recordType: 'advance_applied', isReversed: false,
  reference: '', notes: 'Advance applied to #PUR-1', createdAt: serverTimestamp(),
});
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };
await t('cashier applies a supplier advance to a bill (voucher update + allocation + audit log)', async () => {
  const db = c(CS);
  const b = writeBatch(db);
  b.update(doc(db, `businesses/${B}/vouchers/v_bill`), { paidAmount: 100, remainingAmount: 400, status: 'partial', workflowStatus: 'partial', updatedAt: serverTimestamp() });
  b.set(doc(db, `businesses/${B}/payments/pmt_${CS}`), allocation(CS, 'v_bill'));
  b.set(doc(db, `businesses/${B}/auditLogs/log_${CS}`), { id: `log_${CS}`, userId: CS, businessId: B, action: 'APPLY_ADVANCE', entityType: 'Voucher', entityId: 'v_bill', summary: 'Applied 100', createdAt: serverTimestamp() });
  await assertSucceeds(b.commit());
});
await t('allocation must reference an existing voucher', () =>
  assertFails(setDoc(doc(c(CS), `businesses/${B}/payments/pmt_x`), { ...allocation(CS, 'v_missing'), id: 'pmt_x' })));
await t('unknown recordType is rejected', () =>
  assertFails(setDoc(doc(c(CS), `businesses/${B}/payments/pmt_y`), { ...allocation(CS, 'v_bill'), id: 'pmt_y', recordType: 'gift' })));
await env.cleanup();
console.log(`All ${n} advance-allocation checks passed.`);
