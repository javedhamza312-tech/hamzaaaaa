// Error reports: a signed-in account may add its own short report; nobody can read, change or delete one.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-clienterrors',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: false }).firestore();
const report = (uid, extra = {}) => ({ uid, message: 'x is undefined', stack: 'at a (b.js:1)', path: '/inventory', agent: 'Chrome', version: 'index-abc.js', at: serverTimestamp(), ...extra });
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('an account can add its own error report', () => assertSucceeds(setDoc(doc(as('u1'), 'clientErrors', 'e_1'), report('u1'))));
await t('a report for another account is refused', () => assertFails(setDoc(doc(as('u1'), 'clientErrors', 'e_2'), report('u2'))));
await t('a signed-out visitor cannot add one', () => assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), 'clientErrors', 'e_3'), report('u1'))));
await t('extra fields are refused', () => assertFails(setDoc(doc(as('u1'), 'clientErrors', 'e_4'), report('u1', { balance: 5000 }))));
await t('a too-long message is refused', () => assertFails(setDoc(doc(as('u1'), 'clientErrors', 'e_5'), report('u1', { message: 'x'.repeat(401) }))));
await t('a made-up time is refused', () => assertFails(setDoc(doc(as('u1'), 'clientErrors', 'e_6'), report('u1', { at: new Date('2020-01-01') }))));
await t('nobody can read a report', () => assertFails(getDoc(doc(as('u1'), 'clientErrors', 'e_1'))));
await t('nobody can list reports', () => assertFails(getDocs(collection(as('u1'), 'clientErrors'))));
await t('nobody can change a report', () => assertFails(updateDoc(doc(as('u1'), 'clientErrors', 'e_1'), { message: 'changed' })));
await t('nobody can delete a report', () => assertFails(deleteDoc(doc(as('u1'), 'clientErrors', 'e_1'))));
console.log(`${n} passed`);
await env.cleanup();
