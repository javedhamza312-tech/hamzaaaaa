// Paid-until notes: an account reads only its own; nobody can write one from the app.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-subscriptions',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const A = 'user_a', B = 'user_b';
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), 'subscriptions', A), { paidUntil: '2027-12-06' });
  await setDoc(doc(ctx.firestore(), 'subscriptions', B), { paidUntil: '2027-01-01' });
});
const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: false }).firestore();
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('an account reads its own paid-until note (even before its email is verified)', async () => {
  const snap = await assertSucceeds(getDoc(doc(as(A), 'subscriptions', A)));
  if (snap.data().paidUntil !== '2027-12-06') throw new Error('wrong data');
});
await t("an account cannot read someone else's note", () => assertFails(getDoc(doc(as(A), 'subscriptions', B))));
await t('a signed-out visitor cannot read one', () => assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'subscriptions', A))));
await t('nobody can list all notes', () => assertFails(getDocs(collection(as(A), 'subscriptions'))));
await t('an account cannot give itself more time', () => assertFails(updateDoc(doc(as(A), 'subscriptions', A), { paidUntil: '2099-01-01' })));
await t('an account cannot create its own note', () => assertFails(setDoc(doc(as('user_c'), 'subscriptions', 'user_c'), { paidUntil: '2099-01-01' })));
await t('an account cannot write over another account', () => assertFails(setDoc(doc(as(A), 'subscriptions', B), { paidUntil: '2099-01-01' })));
await t('an account cannot delete its note', () => assertFails(deleteDoc(doc(as(A), 'subscriptions', A))));
console.log(`${n} passed`);
await env.cleanup();
