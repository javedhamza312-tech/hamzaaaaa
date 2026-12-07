// Account deletion requests: an account may ask once and read its own request; nothing else.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-deletionrequests',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: false }).firestore();
const req = (uid, extra = {}) => ({ uid, email: `${uid}@t.dev`, status: 'pending', requestedAt: serverTimestamp(), ...extra });
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('an account can ask for its own deletion', () => assertSucceeds(setDoc(doc(as('u1'), 'deletionRequests', 'u1'), req('u1'))));
await t('it can read its own request', async () => { const s = await assertSucceeds(getDoc(doc(as('u1'), 'deletionRequests', 'u1'))); if (s.data().status !== 'pending') throw new Error('wrong data'); });
await t('it cannot read someone else’s request', () => assertFails(getDoc(doc(as('u2'), 'deletionRequests', 'u1'))));
await t('it cannot ask on behalf of another account', () => assertFails(setDoc(doc(as('u2'), 'deletionRequests', 'u3'), req('u3'))));
await t('a signed-out visitor cannot ask', () => assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), 'deletionRequests', 'u4'), req('u4'))));
await t('a status other than pending is refused', () => assertFails(setDoc(doc(as('u5'), 'deletionRequests', 'u5'), req('u5', { status: 'done' }))));
await t('extra fields are refused', () => assertFails(setDoc(doc(as('u6'), 'deletionRequests', 'u6'), req('u6', { note: 'x' }))));
await t('a made-up time is refused', () => assertFails(setDoc(doc(as('u7'), 'deletionRequests', 'u7'), req('u7', { requestedAt: new Date('2020-01-01') }))));
await t('nobody can list requests', () => assertFails(getDocs(collection(as('u1'), 'deletionRequests'))));
await t('nobody can change a request', () => assertFails(updateDoc(doc(as('u1'), 'deletionRequests', 'u1'), { status: 'done' })));
await t('nobody can delete a request from the app', () => assertFails(deleteDoc(doc(as('u1'), 'deletionRequests', 'u1'))));
console.log(`${n} passed`);
await env.cleanup();
