// Customer statement links: the one thing anybody can read without signing in, and only by its secret token.
// Nothing else becomes public, nobody can list or guess, and only people who manage customers can create or remove.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, writeBatch, serverTimestamp, Timestamp, where } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-portal',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_l', M = 'manager_l', V = 'viewer_l', X = 'stranger_l', BIZ = 'biz_l', OTHER = 'biz_other_l', ACC = 'cust_ali', ACC2 = 'cust_bob';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', BIZ), { businessId: BIZ, ownerId: O, userId: O, businessName: 'P', createdAt: Timestamp.now() });
  await setDoc(doc(db, 'businesses', OTHER), { businessId: OTHER, ownerId: X, userId: X, businessName: 'Q', createdAt: Timestamp.now() });
  for (const [uid, role, perms] of [[M, 'Custom Role', { manageCustomers: true }], [V, 'Viewer', { viewInvoices: true }]]) {
    await setDoc(doc(db, 'businesses', BIZ, 'members', uid), { uid, userId: uid, businessId: BIZ, role, status: 'active', permissions: perms });
  }
  await setDoc(doc(db, 'businesses', BIZ, 'accounts', ACC), { id: ACC, businessId: BIZ, userId: O, name: 'Ali', category: 'Customers' });
});
const TOKEN = 'Ab3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG'; // 32 characters
const TOKEN2 = 'ZZ3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG';
const days = (n) => Timestamp.fromMillis(Date.now() + n * 86400000);
const db = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const pref = (d, token, acc = ACC, biz = BIZ) => doc(d, 'businesses', biz, 'portalLinks', acc);
const pdoc = (d, token) => doc(d, 'customerPortals', token);
const page = (uid, token, changes = {}) => ({
  token, businessId: BIZ, accountId: ACC, createdBy: uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), expiresAt: days(30),
  businessName: 'Hamza Store', businessPhone: '0300', currency: 'PKR', language: 'en', customerName: 'Ali Traders', asOf: '2026-12-07',
  openingBalance: 1000, closingBalance: 1200, truncated: false,
  rows: Array.from({ length: 200 }, (_, i) => ({ d: '2026-01-01', v: 'Sales invoice INV-' + i, dr: 1, cr: 0 })), plans: [{ title: 'Fridge', lines: [{ dueDate: '2026-12-01', amount: 100, paid: 0 }] }], ...changes,
});
const link = (uid, token, changes = {}) => ({ id: ACC, userId: uid, businessId: BIZ, accountId: ACC, token, expiresAt: days(30), createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...changes });
const publish = async (uid, token, pageChanges = {}, linkChanges = {}, acc = ACC) => {
  const d = db(uid);
  const b = writeBatch(d);
  b.set(doc(d, 'businesses', BIZ, 'portalLinks', acc), link(uid, token, { id: acc, accountId: acc, ...linkChanges }));
  b.set(doc(d, 'customerPortals', token), page(uid, token, { accountId: acc, ...pageChanges }));
  await b.commit();
};
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('the owner publishes a customer\'s link (record + page in one batch)', () => assertSucceeds(publish(O, TOKEN)));
await t('a member who manages customers publishes another one', () => assertSucceeds(publish(M, TOKEN2, {}, {}, ACC2)));
await t('ANYONE can read the page by its token, without signing in', () => assertSucceeds(getDoc(pdoc(anon(), TOKEN))));
await t('a stranger signed in can read it too (it is public by design)', () => assertSucceeds(getDoc(pdoc(db(X), TOKEN))));
await t('nobody can LIST the pages, signed in or not', async () => {
  await assertFails(getDocs(collection(anon(), 'customerPortals')));
  await assertFails(getDocs(collection(db(X), 'customerPortals')));
  await assertFails(getDocs(collection(db(O), 'customerPortals')));
  await assertFails(getDocs(query(collection(anon(), 'customerPortals'), where('businessId', '==', BIZ))));
});
await t('a wrong, short or odd token reads nothing', async () => {
  await assertFails(getDoc(pdoc(anon(), 'Ab3dEf6hIj9lMn2pQr5tUv8xYz1CdEfX')));
  await assertFails(getDoc(pdoc(anon(), 'short')));
  await assertFails(getDoc(pdoc(anon(), 'Ab3dEf6hIj9lMn2pQr5tUv8xYz1CdEf-')));
});
await t('the link record, the business, its accounts and members stay private to the public', async () => {
  await assertFails(getDoc(pref(anon(), TOKEN)));
  await assertFails(getDoc(doc(anon(), 'businesses', BIZ)));
  await assertFails(getDoc(doc(anon(), 'businesses', BIZ, 'accounts', ACC)));
  await assertFails(getDocs(collection(anon(), 'businesses', BIZ, 'accounts')));
  await assertFails(getDocs(collection(anon(), 'businesses', BIZ, 'portalLinks')));
});
await t('a viewer and a stranger cannot read the link record', async () => {
  await assertFails(getDoc(pref(db(V), TOKEN)));
  await assertFails(getDoc(pref(db(X), TOKEN)));
});
await t('the owner and the manager read the link record', async () => {
  await assertSucceeds(getDoc(pref(db(O), TOKEN)));
  await assertSucceeds(getDoc(pref(db(M), TOKEN)));
});
await t('an expired page reads nothing', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), 'customerPortals', 'Ex3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG'), { ...page(O, 'Ex3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG'), createdAt: Timestamp.now(), updatedAt: Timestamp.now(), expiresAt: Timestamp.fromMillis(Date.now() - 1000) }));
  await assertFails(getDoc(pdoc(anon(), 'Ex3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG')));
});
await t('refreshing keeps the same link: a manager updates the page and the record', async () => {
  const d = db(M); const b = writeBatch(d);
  b.update(doc(d, 'businesses', BIZ, 'portalLinks', ACC), { token: TOKEN, expiresAt: days(60), userId: M, updatedAt: serverTimestamp() });
  b.update(doc(d, 'customerPortals', TOKEN), { closingBalance: 999, asOf: '2026-12-08', expiresAt: days(60), updatedAt: serverTimestamp() });
  await assertSucceeds(b.commit());
});
await t('a viewer cannot publish', () => assertFails(publish(V, 'Vv3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG')));
await t('a stranger cannot publish into this business', () => assertFails(publish(X, 'Xx3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG')));
await t('signed-out visitors cannot publish', async () => {
  await assertFails(setDoc(pdoc(anon(), 'An3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG'), page(O, 'An3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG')));
});
await t('a page without the business\'s own link record is refused', () => assertFails(setDoc(pdoc(db(O), 'Nr3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG'), page(O, 'Nr3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG', { accountId: 'cust_nolink' }))));
await t('a link record with a different token than the page is refused', () => assertFails(publish(O, 'Mm3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG', {}, { token: 'Mn3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG' }, 'cust_c1')));
await t('a token that is not 32 letters and digits is refused', async () => {
  await assertFails(publish(O, 'tooshort', {}, {}, 'cust_c2'));
  await assertFails(publish(O, 'Ab3dEf6hIj9lMn2pQr5tUv8xYz1CdE-_', {}, {}, 'cust_c3'));
});
await t('somebody else cannot take over a token that already exists', async () => {
  await assertFails(setDoc(pdoc(db(X), TOKEN), page(X, TOKEN, { businessId: OTHER })));
  await assertFails(updateDoc(pdoc(db(X), TOKEN), { closingBalance: 1, updatedAt: serverTimestamp() }));
});
await t('a page cannot be moved to another business', () => assertFails(updateDoc(pdoc(db(O), TOKEN), { businessId: OTHER, updatedAt: serverTimestamp() })));
await t('another business\'s owner cannot delete this page', () => assertFails(deleteDoc(pdoc(db(X), TOKEN))));
await t('a viewer cannot delete or change it', async () => {
  await assertFails(deleteDoc(pdoc(db(V), TOKEN)));
  await assertFails(updateDoc(pdoc(db(V), TOKEN), { closingBalance: 5, updatedAt: serverTimestamp() }));
});
await t('too many rows are refused', () => assertFails(publish(O, 'Rw3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG', { rows: Array.from({ length: 201 }, () => ({ d: 'x', v: 'y', dr: 1, cr: 0 })) }, {}, 'cust_c4')));
await t('an extra field (e.g. a private note) is refused', () => assertFails(publish(O, 'Ex4dEf6hIj9lMn2pQr5tUv8xYz1CdEfG', { privateNotes: 'secret' }, {}, 'cust_c5')));
await t('a missing field is refused', async () => {
  const d = db(O); const b = writeBatch(d); const p = page(O, 'Ms3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG', { accountId: 'cust_c6' }); delete p.closingBalance;
  b.set(doc(d, 'businesses', BIZ, 'portalLinks', 'cust_c6'), link(O, 'Ms3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG', { id: 'cust_c6', accountId: 'cust_c6' }));
  b.set(doc(d, 'customerPortals', 'Ms3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG'), p);
  await assertFails(b.commit());
});
await t('a link valid for more than a year, or already expired, is refused', async () => {
  await assertFails(publish(O, 'Lg3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG', { expiresAt: days(400) }, {}, 'cust_c7'));
  await assertFails(publish(O, 'Ep3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG', { expiresAt: Timestamp.fromMillis(Date.now() - 5000) }, {}, 'cust_c8'));
});
await t('a stale timestamp or somebody else as the creator is refused', async () => {
  await assertFails(publish(O, 'St3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG', { createdAt: Timestamp.fromMillis(1000) }, {}, 'cust_c9'));
  await assertFails(publish(O, 'Cr3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG', { createdBy: M }, {}, 'cust_c10'));
});
await t('a bad language is refused', () => assertFails(publish(O, 'Lq3dEf6hIj9lMn2pQr5tUv8xYz1CdEfG', { language: 'fr' }, {}, 'cust_c11')));
await t('stopping sharing removes both; the old link then reads nothing', async () => {
  const d = db(O); const b = writeBatch(d);
  b.delete(doc(d, 'businesses', BIZ, 'portalLinks', ACC));
  b.delete(doc(d, 'customerPortals', TOKEN));
  await assertSucceeds(b.commit());
  await assertFails(getDoc(pdoc(anon(), TOKEN)));
});
await t('the manager stops the other link too', async () => {
  const d = db(M); const b = writeBatch(d);
  b.delete(doc(d, 'businesses', BIZ, 'portalLinks', ACC2));
  b.delete(doc(d, 'customerPortals', TOKEN2));
  await assertSucceeds(b.commit());
});
await env.cleanup();
console.log(`All ${n} customer portal rule checks passed.`);
