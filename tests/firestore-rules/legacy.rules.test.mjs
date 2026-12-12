// Legacy / hidden account docs must be recoverable:
// - docs written before `businessId` existed (userId == owner) are listable via userId,
// - docs with a foreign userId and no businessId are invisible to tenant queries but can be
//   read by id and re-linked (stamped with businessId) by the owner / account managers.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, getDocs, writeBatch, collection, query, where, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-legacy',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_uid_1', ADM = 'admin_1', SP = 'sales_1';
const accPath = `businesses/${O}/accounts`;

await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', O), { businessId: O, ownerId: O, userId: O, businessName: 'Personal', currency: 'PKR', language: 'en', initialized: true, migrationVersion: 2 });
  await setDoc(doc(db, `businesses/${O}/members/${ADM}`), { uid: ADM, userId: ADM, businessId: O, role: 'Admin', status: 'active', permissions: {} });
  await setDoc(doc(db, `businesses/${O}/members/${SP}`), { uid: SP, userId: SP, businessId: O, role: 'Salesperson', status: 'active', permissions: { manageCustomers: true } });
  for (const [id, code, cat] of [['sys_cash_main', 'CASH_MAIN', 'Cash-in-hand'], ['sys_sales_main', 'SALES_MAIN', 'Income Accounts'], ['sys_purchase_main', 'PURCHASE_MAIN', 'Expense Accounts']]) {
    await setDoc(doc(db, `${accPath}/${id}`), { id, userId: O, name: code, category: cat, openingBalance: 0, openingType: 'Dr', phone: '', address: '', ntn: '', notes: '', isSystem: true, systemCode: code, createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01') });
  }
  // Hidden: foreign userId and no businessId
  await setDoc(doc(db, `${accPath}/sys_tax_payable`), { id: 'sys_tax_payable', userId: 'some_other_uid', name: 'GST / Tax Account', category: 'Liabilities', openingBalance: 0, openingType: 'Cr', isSystem: true, systemCode: 'TAX_PAYABLE', createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01') });
});

const c = (u) => env.authenticatedContext(u, { email: `${u}@t.dev`, email_verified: true }).firestore();
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };
const ids = (snap) => snap.docs.map((d) => d.id);

await t('owner can list legacy accounts via userId', async () => {
  const s = await assertSucceeds(getDocs(query(collection(c(O), accPath), where('userId', '==', O))));
  if (s.size !== 3) throw new Error('expected 3, got ' + s.size);
});
await t('team member can list legacy accounts via userId == business id', async () => {
  const s = await assertSucceeds(getDocs(query(collection(c(SP), accPath), where('userId', '==', O))));
  if (s.size !== 3) throw new Error('expected 3');
});
await t('outsider cannot list them', () => assertFails(getDocs(query(collection(c('stranger'), accPath), where('userId', '==', O)))));
await t('owner can stamp businessId on legacy system accounts (batch)', async () => {
  const db = c(O);
  const b = writeBatch(db);
  for (const id of ['sys_cash_main', 'sys_sales_main', 'sys_purchase_main']) b.update(doc(db, `${accPath}/${id}`), { businessId: O, updatedAt: serverTimestamp() });
  await assertSucceeds(b.commit());
});
await t('stamping with a different businessId is rejected', async () => {
  const db = c(ADM);
  await assertFails(updateDoc(doc(db, `${accPath}/sys_cash_main`), { businessId: 'biz_other', updatedAt: serverTimestamp() }));
});
await t('after stamping, businessId query returns them', async () => {
  const s = await assertSucceeds(getDocs(query(collection(c(ADM), accPath), where('businessId', '==', O))));
  if (s.size !== 3) throw new Error('expected 3, got ' + s.size);
});
await t('hidden doc (foreign userId, no businessId) is invisible to both tenant queries', async () => {
  const db = c(O);
  const a = await getDocs(query(collection(db, accPath), where('businessId', '==', O)));
  const b = await getDocs(query(collection(db, accPath), where('userId', '==', O)));
  if ([...ids(a), ...ids(b)].includes('sys_tax_payable')) throw new Error('should be hidden');
});
await t('...but readable by id and re-linkable by the owner, then visible', async () => {
  const db = c(O);
  const s = await assertSucceeds(getDoc(doc(db, `${accPath}/sys_tax_payable`)));
  if (!s.exists()) throw new Error('missing');
  await assertSucceeds(updateDoc(doc(db, `${accPath}/sys_tax_payable`), { businessId: O, updatedAt: serverTimestamp() }));
  const a = await getDocs(query(collection(db, accPath), where('businessId', '==', O)));
  if (!ids(a).includes('sys_tax_payable')) throw new Error('still hidden');
});

await env.cleanup();
console.log(`All ${n} legacy-account checks passed.`);
