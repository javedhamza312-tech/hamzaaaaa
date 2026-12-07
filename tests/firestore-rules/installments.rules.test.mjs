// Instalment plans: people who can create invoices may make and change them; viewers may read; nobody sees another business's.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, serverTimestamp, Timestamp, where } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-installments',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_q', S = 'seller_q', V = 'viewer_q', X = 'stranger_q', BIZ = 'biz_q', OTHER = 'biz_other_q';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', BIZ), { businessId: BIZ, ownerId: O, userId: O, businessName: 'P', createdAt: Timestamp.now() });
  await setDoc(doc(db, 'businesses', OTHER), { businessId: OTHER, ownerId: X, userId: X, businessName: 'Q', createdAt: Timestamp.now() });
  for (const [uid, role] of [[S, 'Salesperson'], [V, 'Viewer']]) {
    await setDoc(doc(db, 'businesses', BIZ, 'members', uid), { uid, userId: uid, businessId: BIZ, role, status: 'active', permissions: { viewInvoices: true, createInvoices: uid === S, deleteInvoices: false } });
  }
});
const db = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore();
const ref = (uid, id, biz = BIZ) => doc(db(uid), 'businesses', biz, 'installmentPlans', id);
const lines = (k) => Array.from({ length: k }, (_, i) => ({ dueDate: `2027-0${(i % 9) + 1}-10`, amount: 100 }));
const plan = (uid, id, changes = {}) => ({
  id, userId: uid, businessId: BIZ, partyAccountId: 'ali', partyName: 'Ali Traders', title: 'Fridge', totalAmount: 600, startDate: '2026-12-07',
  installments: lines(6), status: 'active', notes: 'ن'.repeat(400), createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...changes,
});
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('owner creates a full plan', () => assertSucceeds(setDoc(ref(O, 'p1'), plan(O, 'p1'))));
await t('salesperson creates a plan', () => assertSucceeds(setDoc(ref(S, 'p2'), plan(S, 'p2'))));
await t('a plan of 60 instalments saves', () => assertSucceeds(setDoc(ref(O, 'p60'), plan(O, 'p60', { installments: lines(60), totalAmount: 6000 }))));
await t('owner closes a plan', () => assertSucceeds(updateDoc(ref(O, 'p1'), { status: 'closed', updatedAt: serverTimestamp() })));
await t('salesperson changes the schedule', () => assertSucceeds(updateDoc(ref(S, 'p2'), { installments: lines(3), totalAmount: 300, updatedAt: serverTimestamp() })));
await t('viewer reads one plan', () => assertSucceeds(getDoc(ref(V, 'p1'))));
await t('viewer lists the plans of the business', () => assertSucceeds(getDocs(query(collection(db(V), 'businesses', BIZ, 'installmentPlans'), where('businessId', '==', BIZ)))));
await t('viewer cannot create', () => assertFails(setDoc(ref(V, 'pv'), plan(V, 'pv'))));
await t('viewer cannot change', () => assertFails(updateDoc(ref(V, 'p1'), { status: 'active', updatedAt: serverTimestamp() })));
await t('viewer cannot delete', () => assertFails(deleteDoc(ref(V, 'p1'))));
await t('stranger cannot read', () => assertFails(getDoc(ref(X, 'p1'))));
await t('stranger cannot list this business', () => assertFails(getDocs(query(collection(db(X), 'businesses', BIZ, 'installmentPlans'), where('businessId', '==', BIZ)))));
await t('stranger cannot create here', () => assertFails(setDoc(ref(X, 'px'), plan(X, 'px'))));
await t('a plan cannot be written into another business under this one\'s stamp', () => assertFails(setDoc(ref(O, 'po', OTHER), plan(O, 'po', { businessId: BIZ }))));
await t('signed-out visitor cannot read', () => assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'businesses', BIZ, 'installmentPlans', 'p1'))));
await t('owner deletes a plan', () => assertSucceeds(deleteDoc(ref(O, 'p60'))));
await t('zero total is rejected', () => assertFails(setDoc(ref(O, 'b1'), plan(O, 'b1', { totalAmount: 0 }))));
await t('negative total is rejected', () => assertFails(setDoc(ref(O, 'b2'), plan(O, 'b2', { totalAmount: -5 }))));
await t('no instalments is rejected', () => assertFails(setDoc(ref(O, 'b3'), plan(O, 'b3', { installments: [] }))));
await t('61 instalments are rejected', () => assertFails(setDoc(ref(O, 'b4'), plan(O, 'b4', { installments: lines(61) }))));
await t('bad status is rejected', () => assertFails(setDoc(ref(O, 'b5'), plan(O, 'b5', { status: 'done' }))));
await t('unknown field is rejected', () => assertFails(setDoc(ref(O, 'b6'), plan(O, 'b6', { hacked: true }))));
await t('missing customer is rejected', () => assertFails(setDoc(ref(O, 'b7'), plan(O, 'b7', { partyAccountId: '' }))));
await t('id that does not match the document is rejected', () => assertFails(setDoc(ref(O, 'b8'), plan(O, 'b8', { id: 'other' }))));
await t('somebody else as the creator is rejected', () => assertFails(setDoc(ref(O, 'b9'), plan(O, 'b9', { userId: S }))));
await t('stale timestamp is rejected', () => assertFails(setDoc(ref(O, 'b10'), plan(O, 'b10', { createdAt: Timestamp.fromMillis(1000) }))));
await t('the creator cannot be changed on update', () => assertFails(updateDoc(ref(O, 'p2'), { userId: O, updatedAt: serverTimestamp() })));
await env.cleanup();
console.log(`All ${n} instalment plan checks passed.`);
