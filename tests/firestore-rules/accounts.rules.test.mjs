import fs from 'node:fs';
import assert from 'node:assert/strict';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, collection, query, where, serverTimestamp, writeBatch,
} from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-coa',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});

const A = 'owner_a', B = 'owner_b', SP = 'sales_person';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  for (const [biz, owner] of [['biz_a', A], ['biz_b', B]]) {
    await setDoc(doc(db, 'businesses', biz), { businessId: biz, ownerId: owner, userId: owner, businessName: biz, currency: 'PKR', language: 'en', initialized: true });
    await setDoc(doc(db, 'businesses', biz, 'members', owner), { uid: owner, userId: owner, businessId: biz, role: 'Owner', status: 'active', permissions: {} });
  }
  await setDoc(doc(db, 'businesses', 'biz_a', 'members', SP), {
    uid: SP, userId: SP, businessId: 'biz_a', role: 'Salesperson', status: 'active',
    permissions: { manageCustomers: true, manageAccounts: false, createInvoices: true },
  });
});

const ctxOf = (uid) => env.authenticatedContext(uid, { email: `${uid}@test.dev`, email_verified: true }).firestore();
const dbA = ctxOf(A), dbB = ctxOf(B), dbSP = ctxOf(SP);

const account = (id, uid, extra = {}) => ({
  id, userId: uid, businessId: 'biz_a', name: 'Purchase Test Account', category: 'Expense Accounts',
  subGroup: '', groupName: '', accountCode: '', openingBalance: 0, openingType: 'Dr', phone: '', address: '', ntn: '', notes: '',
  isSystem: false, systemCode: '', isActive: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
});
const sysAccount = (id, code, category, uid = A) => account(id, uid, {
  name: code, category, isSystem: true, systemCode: code, accountCode: '9999', groupName: 'Test',
});

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log(`PASS: ${name}`); };

await t('TEST 1 (rules): owner creates a new Purchase account and it is retrievable', async () => {
  await assertSucceeds(setDoc(doc(dbA, 'businesses/biz_a/accounts/acc_p1'), account('acc_p1', A)));
  const snap = await assertSucceeds(getDoc(doc(dbA, 'businesses/biz_a/accounts/acc_p1')));
  assert.equal(snap.data().name, 'Purchase Test Account');
  const list = await assertSucceeds(getDocs(query(collection(dbA, 'businesses/biz_a/accounts'), where('businessId', '==', 'biz_a'))));
  assert.ok(list.docs.some((d) => d.id === 'acc_p1'));
});

await t('Cross-tenant isolation: business B cannot read, list or write business A accounts', async () => {
  await assertFails(getDoc(doc(dbB, 'businesses/biz_a/accounts/acc_p1')));
  await assertFails(getDocs(query(collection(dbB, 'businesses/biz_a/accounts'), where('businessId', '==', 'biz_a'))));
  await assertFails(setDoc(doc(dbB, 'businesses/biz_a/accounts/acc_evil'), account('acc_evil', B)));
});

await t('Unauthenticated access denied', async () => {
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'businesses/biz_a/accounts/acc_p1')));
});

await t('COA init: owner creates system accounts with known codes; unknown codes rejected', async () => {
  await assertSucceeds(setDoc(doc(dbA, 'businesses/biz_a/accounts/sys_sales_main'), sysAccount('sys_sales_main', 'SALES_MAIN', 'Income Accounts')));
  await assertSucceeds(setDoc(doc(dbA, 'businesses/biz_a/accounts/sys_inventory_main'), sysAccount('sys_inventory_main', 'INVENTORY_MAIN', 'Assets')));
  await assertFails(setDoc(doc(dbA, 'businesses/biz_a/accounts/sys_bogus'), sysAccount('sys_bogus', 'BOGUS_CODE', 'Assets')));
});

await t('Salesperson (no manageAccounts) can add a customer account but cannot create system accounts', async () => {
  await assertSucceeds(setDoc(doc(dbSP, 'businesses/biz_a/accounts/acc_c1'), account('acc_c1', SP, { name: 'Cust', category: 'Customers' })));
  await assertFails(setDoc(doc(dbSP, 'businesses/biz_a/accounts/sys_cogs'), sysAccount('sys_cogs', 'COST_OF_GOODS_SOLD', 'Expense Accounts', SP)));
});

await t('System accounts: rename allowed; category change, deactivation and deletion denied', async () => {
  const ref = doc(dbA, 'businesses/biz_a/accounts/sys_sales_main');
  await assertSucceeds(updateDoc(ref, { name: 'Sales Revenue', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref, { category: 'Expense Accounts', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref, { isActive: false, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref, { systemCode: 'PURCHASE_MAIN', updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(ref));
});

await t('Regular accounts: deactivate / reactivate allowed', async () => {
  const ref = doc(dbA, 'businesses/biz_a/accounts/acc_p1');
  await assertSucceeds(updateDoc(ref, { isActive: false, updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(ref, { isActive: true, updatedAt: serverTimestamp() }));
});

await t('COA repair "link existing account": one-way, known code only, manager only', async () => {
  await assertSucceeds(setDoc(doc(dbA, 'businesses/biz_a/accounts/acc_cash_user'), account('acc_cash_user', A, { name: 'Cash', category: 'Cash-in-hand' })));
  const ref = doc(dbA, 'businesses/biz_a/accounts/acc_cash_user');
  await assertFails(updateDoc(doc(dbSP, 'businesses/biz_a/accounts/acc_cash_user'), { isSystem: true, systemCode: 'CASH_MAIN', accountCode: '1010', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref, { isSystem: true, systemCode: 'NOT_A_CODE', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(ref, { isSystem: true, systemCode: 'CASH_MAIN', accountCode: '1010', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref, { systemCode: 'BANK_MAIN', updatedAt: serverTimestamp() }));
});

await t('Journal entries: a two-sided or zero line is rejected at create time', async () => {
  const batch = writeBatch(dbA);
  batch.set(doc(dbA, 'businesses/biz_a/journalEntries/jr_bad'), {
    id: 'jr_bad', userId: A, businessId: 'biz_a', voucherId: 'vch_x', voucherNumber: 'X-1', voucherType: 'purchase',
    date: '2026-11-29', accountId: 'sys_inventory_main', accountName: 'Inventory', accountCategory: 'Assets',
    debit: 0, credit: 0, narration: '', createdAt: serverTimestamp(),
  });
  await assertFails(batch.commit());
});

await env.cleanup();
console.log(`\nAll ${n} Firestore security-rules checks passed against the emulator.`);
