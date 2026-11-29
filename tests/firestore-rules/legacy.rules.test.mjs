// Legacy account docs (written before `businessId` existed) must be readable via userId and
// stampable with businessId by the owner / account managers.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDocs, writeBatch, collection, query, where, serverTimestamp } from 'firebase/firestore';
const env = await initializeTestEnvironment({ projectId: 'demo-legacy', firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8089 } });
const O = 'owner_uid_1', ADM = 'admin_1', SP = 'sales_1';
await env.withSecurityRulesDisabled(async (ctx) => { const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', O), { businessId: O, ownerId: O, userId: O, businessName: 'Personal', currency: 'PKR', language: 'en', initialized: true, migrationVersion: 2 });
  await setDoc(doc(db, `businesses/${O}/members/${ADM}`), { uid: ADM, userId: ADM, businessId: O, role: 'Admin', status: 'active', permissions: {} });
  await setDoc(doc(db, `businesses/${O}/members/${SP}`), { uid: SP, userId: SP, businessId: O, role: 'Salesperson', status: 'active', permissions: { manageCustomers: true } });
  for (const [id, code, cat] of [['sys_cash_main', 'CASH_MAIN', 'Cash-in-hand'], ['sys_sales_main', 'SALES_MAIN', 'Income Accounts'], ['sys_purchase_main', 'PURCHASE_MAIN', 'Expense Accounts']])
    await setDoc(doc(db, `businesses/${O}/accounts/${id}`), { id, userId: O, name: code, category: cat, openingBalance: 0, openingType: 'Dr', phone: '', address: '', ntn: '', notes: '', isSystem: true, systemCode: code, createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01') });
});
const c = (u) => env.authenticatedContext(u, { email: `${u}@t.dev`, email_verified: true }).firestore();
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };
await t('owner can list legacy accounts via userId', async () => { const s = await assertSucceeds(getDocs(query(collection(c(O), `businesses/${O}/accounts`), where('userId', '==', O)))); if (s.size !== 3) throw new Error('expected 3, got ' + s.size); });
await t('team member can list legacy accounts via userId == business id', async () => { const s = await assertSucceeds(getDocs(query(collection(c(SP), `businesses/${O}/accounts`), where('userId', '==', O)))); if (s.size !== 3) throw new Error('expected 3'); });
await t('outsider cannot list them', () => assertFails(getDocs(query(collection(c('stranger'), `businesses/${O}/accounts`), where('userId', '==', O)))));
await t('owner can stamp businessId on legacy system accounts (batch)', async () => { const db = c(O); const b = writeBatch(db); for (const id of ['sys_cash_main', 'sys_sales_main', 'sys_purchase_main']) b.update(doc(db, `businesses/${O}/accounts/${id}`), { businessId: O, updatedAt: serverTimestamp() }); await assertSucceeds(b.commit()); });
await t('stamping with a different businessId is rejected', async () => { const db = c(ADM); const b = writeBatch(db); b.update(doc(db, `businesses/${O}/accounts/sys_cash_main`), { businessId: 'biz_other', updatedAt: serverTimestamp() }); await assertFails(b.commit()); });
await t('after stamping, businessId query returns them', async () => { const s = await assertSucceeds(getDocs(query(collection(c(ADM), `businesses/${O}/accounts`), where('businessId', '==', O)))); if (s.size !== 3) throw new Error('expected 3'); });
await env.cleanup();
console.log(`All ${n} legacy-account checks passed.`);
