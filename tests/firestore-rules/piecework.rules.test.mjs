// Piece work: only people who manage expenses (and the owner) can read or change the entries and payments.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, serverTimestamp, Timestamp, where } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-piecework',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_w', E = 'expenses_w', NE = 'noDelete_w', V = 'viewer_w', S = 'sales_w', X = 'stranger_w', BIZ = 'biz_w';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', BIZ), { businessId: BIZ, ownerId: O, userId: O, businessName: 'W', createdAt: Timestamp.now() });
  for (const [uid, role, perms] of [[E, 'Custom Role', { manageExpenses: true, deleteInvoices: true }], [NE, 'Custom Role', { manageExpenses: true }], [V, 'Viewer', { viewInvoices: true }], [S, 'Salesperson', { createInvoices: true }]]) {
    await setDoc(doc(db, 'businesses', BIZ, 'members', uid), { uid, userId: uid, businessId: BIZ, role, status: 'active', permissions: perms });
  }
});
const db = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore();
const ref = (uid, id) => doc(db(uid), 'businesses', BIZ, 'pieceRecords', id);
const entry = (uid, id, changes = {}) => ({ id, userId: uid, businessId: BIZ, kind: 'day', date: '2026-12-08', weekStart: '2026-12-07', pieces: 120, rate: 12.5, note: 'x', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...changes });
const payment = (uid, id, changes = {}) => ({ id, userId: uid, businessId: BIZ, kind: 'pay', date: '2026-12-12', weekStart: '2026-12-07', amount: 1500, voucherId: 'v1', note: 'n', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...changes });
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('owner adds a day entry', () => assertSucceeds(setDoc(ref(O, 'd1'), entry(O, 'd1'))));
await t('expenses member adds a day entry', () => assertSucceeds(setDoc(ref(E, 'd2'), entry(E, 'd2'))));
await t('owner records a payment', () => assertSucceeds(setDoc(ref(O, 'p1'), payment(O, 'p1'))));
await t('an entry can be edited (pieces and rate)', () => assertSucceeds(updateDoc(ref(O, 'd1'), { pieces: 150, rate: 13, updatedAt: serverTimestamp() })));
await t('another member can edit an entry somebody else created (the creator stays as it was)', () => assertSucceeds(updateDoc(ref(E, 'd1'), { pieces: 160, updatedAt: serverTimestamp() })));
await t('expenses member lists the records', () => assertSucceeds(getDocs(query(collection(db(E), 'businesses', BIZ, 'pieceRecords'), where('businessId', '==', BIZ)))));
await t('viewer cannot read or list', async () => {
  await assertFails(getDoc(ref(V, 'd1')));
  await assertFails(getDocs(query(collection(db(V), 'businesses', BIZ, 'pieceRecords'), where('businessId', '==', BIZ))));
});
await t('salesperson cannot write', () => assertFails(setDoc(ref(S, 'd3'), entry(S, 'd3'))));
await t('stranger and signed-out visitor cannot read', async () => {
  await assertFails(getDoc(ref(X, 'd1')));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'businesses', BIZ, 'pieceRecords', 'd1')));
});
await t('negative pieces, rate or amount is rejected', async () => {
  await assertFails(setDoc(ref(O, 'b1'), entry(O, 'b1', { pieces: -1 })));
  await assertFails(setDoc(ref(O, 'b2'), entry(O, 'b2', { rate: -2 })));
  await assertFails(setDoc(ref(O, 'b3'), payment(O, 'b3', { amount: -5 })));
});
await t('unknown kind (the old "rate" kind too) is rejected', async () => {
  await assertFails(setDoc(ref(O, 'b4'), entry(O, 'b4', { kind: 'bonus' })));
  await assertFails(setDoc(ref(O, 'b5'), entry(O, 'b5', { kind: 'rate' })));
});
await t('unknown field, bad date, id mismatch and wrong creator are rejected', async () => {
  await assertFails(setDoc(ref(O, 'b6'), entry(O, 'b6', { hacked: 1 })));
  await assertFails(setDoc(ref(O, 'b7'), entry(O, 'b7', { date: '8-12-2026' })));
  await assertFails(setDoc(ref(O, 'b8'), entry(O, 'b8', { id: 'other' })));
  await assertFails(setDoc(ref(O, 'b9'), entry(S, 'b9')));
});
await t('the kind and the creator cannot be changed on update', async () => {
  await assertFails(updateDoc(ref(O, 'd1'), { kind: 'pay', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(O, 'd1'), { userId: E, updatedAt: serverTimestamp() }));
});
await t('delete needs the delete permission', async () => {
  await assertFails(deleteDoc(ref(NE, 'd1')));
  await assertFails(deleteDoc(ref(V, 'd1')));
  await assertSucceeds(deleteDoc(ref(E, 'd2')));
});
await env.cleanup();
console.log(`All ${n} piece work rule checks passed.`);
