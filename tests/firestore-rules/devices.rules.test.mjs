// Device places: a paid account can use only as many devices as were paid for.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, setDoc, deleteDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-devices',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const A = 'user_a', B = 'user_b', C = 'user_c';
const old = Timestamp.fromDate(new Date(Date.now() - 40 * 86400000));
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'subscriptions', A), { paidUntil: '2027-12-06', devices: 2 });
  await setDoc(doc(db, 'subscriptions', B), { paidUntil: '2027-12-06' }); // no devices field = 1 device
  await setDoc(doc(db, 'subscriptions', C), { paidUntil: '2027-12-06', devices: 2 });
  await setDoc(doc(db, 'subscriptions', C, 'devices', 'slot1'), { deviceId: 'old-device-1', lastSeen: old });
  await setDoc(doc(db, 'subscriptions', C, 'devices', 'slot2'), { deviceId: 'fresh-device-2', lastSeen: Timestamp.now() });
});
const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: false }).firestore();
const slot = (db, uid, s) => doc(db, 'subscriptions', uid, 'devices', s);
const mine = (id) => ({ deviceId: id, lastSeen: serverTimestamp() });
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('2 devices paid: first and second place can be taken', async () => {
  const db = as(A);
  await assertSucceeds(setDoc(slot(db, A, 'slot1'), mine('device-aaaa-1')));
  await assertSucceeds(setDoc(slot(db, A, 'slot2'), mine('device-bbbb-2')));
});
await t('2 devices paid: a third place is refused', () => assertFails(setDoc(slot(as(A), A, 'slot3'), mine('device-cccc-3'))));
await t('no devices field means 1 device: slot1 yes, slot2 no', async () => {
  const db = as(B);
  await assertSucceeds(setDoc(slot(db, B, 'slot1'), mine('device-bbbb-1')));
  await assertFails(setDoc(slot(db, B, 'slot2'), mine('device-bbbb-2')));
});
await t('odd place names are refused', async () => {
  const db = as(A);
  for (const s of ['slot0', 'slot21', 'slotx', 'other', 'slot01']) await assertFails(setDoc(slot(db, A, s), mine('device-dddd-4')));
});
await t('the same device can refresh its own place', () => assertSucceeds(setDoc(slot(as(A), A, 'slot1'), mine('device-aaaa-1'))));
await t('another device cannot take a busy place', () => assertFails(setDoc(slot(as(A), A, 'slot1'), mine('device-zzzz-9'))));
await t('a place unused for 30 days can be taken over', () => assertSucceeds(setDoc(slot(as(C), C, 'slot1'), mine('device-new-cc1'))));
await t('a recently used place cannot be taken over', () => assertFails(setDoc(slot(as(C), C, 'slot2'), mine('device-new-cc2'))));
await t('a client cannot choose its own time', () => assertFails(setDoc(slot(as(A), A, 'slot1'), { deviceId: 'device-aaaa-1', lastSeen: old })));
await t('extra fields and short ids are refused', async () => {
  const db = as(A);
  await assertFails(setDoc(slot(db, A, 'slot1'), { ...mine('device-aaaa-1'), extra: 1 }));
  await assertFails(setDoc(slot(db, A, 'slot1'), mine('short')));
});
await t('an account reads only its own places', async () => {
  await assertSucceeds(getDocs(collection(as(A), 'subscriptions', A, 'devices')));
  await assertFails(getDocs(collection(as(A), 'subscriptions', B, 'devices')));
  await assertFails(getDoc(slot(env.unauthenticatedContext().firestore(), A, 'slot1')));
});
await t('an account cannot touch another account\'s places', () => assertFails(setDoc(slot(as(A), B, 'slot1'), mine('device-aaaa-1'))));
await t('a place cannot be deleted from the app', () => assertFails(deleteDoc(slot(as(A), A, 'slot1'))));
console.log(`${n} passed`);
await env.cleanup();
