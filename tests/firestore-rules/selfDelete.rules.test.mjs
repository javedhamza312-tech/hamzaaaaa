// Self-service account deletion: an owner who just signed in and wrote a deletion request can remove their own
// records; nobody else can, and nothing of another account can be touched.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDocs, collection, setDoc, deleteDoc, writeBatch, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-selfdelete',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
await env.clearFirestore();
const now = () => Math.floor(Date.now() / 1000);
const as = (uid, age = 0) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true, auth_time: now() - age }).firestore();
const ask = (uid) => setDoc(doc(as(uid), 'deletionRequests', uid), { uid, email: '', status: 'pending', requestedAt: serverTimestamp() });
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  for (const uid of ['owner', 'other']) {
    await setDoc(doc(db, 'businesses', uid), { userId: uid, ownerId: uid });
    await setDoc(doc(db, 'users', uid), { uid });
    await setDoc(doc(db, 'users', uid, 'businessMemberships', uid), { userId: uid });
    for (const name of ['accounts', 'vouchers', 'journalEntries', 'auditLogs', 'backups', 'stockMovements', 'preferences']) {
      await setDoc(doc(db, 'businesses', uid, name, 'x1'), { businessId: uid, date: '2020-01-01' });
    }
  }
  const many = writeBatch(db);
  for (let i = 0; i < 100; i++) many.set(doc(db, 'businesses', 'owner', 'journalEntries', `j${i}`), { businessId: 'owner', date: '2020-01-01' });
  await many.commit();
});
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };
const entry = (db, uid) => doc(db, 'businesses', uid, 'auditLogs', 'x1');

await t('without a request nothing extra can be deleted', () => assertFails(deleteDoc(entry(as('owner'), 'owner'))));
await assertSucceeds(ask('owner'));
await t('an old sign-in is not enough', () => assertFails(deleteDoc(entry(as('owner', 3600), 'owner'))));
await t('a request gives no power over another account', () => assertFails(deleteDoc(entry(as('owner'), 'other'))));
await t('nor over its business, profile or memberships', async () => {
  await assertFails(deleteDoc(doc(as('owner'), 'businesses', 'other')));
  await assertFails(deleteDoc(doc(as('owner'), 'users', 'other')));
  await assertFails(deleteDoc(doc(as('owner'), 'users', 'other', 'businessMemberships', 'other')));
  await assertFails(getDocs(collection(as('owner'), 'businesses', 'other', 'vouchers')));
});
await t('the owner can list and delete every collection', async () => {
  const db = as('owner');
  for (const name of ['accounts', 'vouchers', 'journalEntries', 'auditLogs', 'backups', 'stockMovements', 'preferences']) {
    const found = await assertSucceeds(getDocs(collection(db, 'businesses', 'owner', name)));
    const batch = writeBatch(db);
    found.docs.forEach((d) => batch.delete(d.ref));
    await assertSucceeds(batch.commit());
  }
});
await t('then the business, membership and profile', async () => {
  await assertSucceeds(deleteDoc(doc(as('owner'), 'businesses', 'owner')));
  await assertSucceeds(deleteDoc(doc(as('owner'), 'users', 'owner', 'businessMemberships', 'owner')));
  await assertSucceeds(deleteDoc(doc(as('owner'), 'users', 'owner')));
});
console.log(`${n} passed`);
await env.cleanup();
