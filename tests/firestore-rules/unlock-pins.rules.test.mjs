// Access PINs: a signed-in user can look up ONE registered fingerprint by its exact name; nothing else.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, query, where, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-unlock-pins',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const sha = (s) => createHash('sha256').update(s).digest('hex');
const REGISTERED = sha('Correct-Horse-9');
const UNKNOWN = sha('not-a-registered-pin');
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), 'unlockPins', REGISTERED), { note: 'owner added this in the console' });
});
const user = env.authenticatedContext('user_a', { email: 'a@t.dev', email_verified: true }).firestore();
const anon = env.unauthenticatedContext().firestore();
const pin = (db, id) => doc(db, 'unlockPins', id);
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('a signed-in user finds a registered fingerprint', async () => {
  const snap = await assertSucceeds(getDoc(pin(user, REGISTERED)));
  if (!snap.exists()) throw new Error('registered PIN not found');
});
await t('an unregistered fingerprint is simply "not found"', async () => {
  const snap = await assertSucceeds(getDoc(pin(user, UNKNOWN)));
  if (snap.exists()) throw new Error('unknown PIN found');
});
await t('nobody can list the PINs, with or without a filter', async () => {
  await assertFails(getDocs(collection(user, 'unlockPins')));
  await assertFails(getDocs(query(collection(user, 'unlockPins'), where('note', '>=', ''))));
});
await t('a signed-out visitor cannot even look one up', () => assertFails(getDoc(pin(anon, REGISTERED))));
await t('names that are not a 64-character fingerprint are refused', async () => {
  for (const id of ['1005', '10052005', REGISTERED.toUpperCase(), REGISTERED.slice(1), REGISTERED + '0', 'zz' + REGISTERED.slice(2)]) {
    await assertFails(getDoc(pin(user, id)));
  }
});
await t('nobody can add, change or delete a PIN from the app', async () => {
  await assertFails(setDoc(pin(user, UNKNOWN), { note: 'let me in' }));
  await assertFails(updateDoc(pin(user, REGISTERED), { note: 'changed' }));
  await assertFails(deleteDoc(pin(user, REGISTERED)));
  await assertFails(setDoc(pin(anon, UNKNOWN), { note: 'x' }));
});
console.log(`${n} passed`);
await env.cleanup();
