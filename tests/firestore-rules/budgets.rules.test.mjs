// Budget limits: only people who manage the business may change them; members may read them.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-budgets',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_b', A = 'admin_b', V = 'viewer_b', X = 'stranger_b', BIZ = 'biz_b';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', BIZ), { businessId: BIZ, ownerId: O, userId: O, businessName: 'P', createdAt: Timestamp.now() });
  for (const [uid, role] of [[A, 'Admin'], [V, 'Viewer']]) {
    await setDoc(doc(db, 'businesses', BIZ, 'members', uid), { uid, userId: uid, businessId: BIZ, role, status: 'active', permissions: { viewAccounts: true } });
  }
});
const db = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore();
const ref = (uid, id = 'budgets') => doc(db(uid), 'businesses', BIZ, 'preferences', id);
const data = (changes = {}) => ({ businessId: BIZ, limits: { acc1: 5000 }, updatedAt: serverTimestamp(), ...changes });
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('owner reads before anything is saved', () => assertSucceeds(getDoc(ref(O))));
await t('owner saves limits', () => assertSucceeds(setDoc(ref(O), data())));
await t('owner clears all limits', () => assertSucceeds(setDoc(ref(O), data({ limits: {} }))));
await t('admin updates', () => assertSucceeds(setDoc(ref(A), data({ limits: { acc1: 1, acc2: 2 } }))));
await t('viewer reads', () => assertSucceeds(getDoc(ref(V))));
await t('viewer cannot write', () => assertFails(setDoc(ref(V), data())));
await t('stranger cannot read', () => assertFails(getDoc(ref(X))));
await t('stranger cannot write', () => assertFails(setDoc(ref(X), data())));
await t('signed-out visitor cannot read', () => assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'businesses', BIZ, 'preferences', 'budgets'))));
await t('limits that are not a map are rejected', () => assertFails(setDoc(ref(O), data({ limits: 5 }))));
await t('more than 100 limits are rejected', () => assertFails(setDoc(ref(O), data({ limits: Object.fromEntries(Array.from({ length: 101 }, (_, i) => ['a' + i, 1])) }))));
await t('unknown field is rejected', () => assertFails(setDoc(ref(O), data({ hacked: true }))));
await t('another business id is rejected', () => assertFails(setDoc(ref(O), data({ businessId: 'other' }))));
await t('a stale timestamp is rejected', () => assertFails(setDoc(ref(O), data({ updatedAt: Timestamp.fromMillis(1000) }))));
await t('other preference documents are still refused', () => assertFails(setDoc(ref(O, 'secret'), data())));
await t('messaging settings still work', () => assertSucceeds(setDoc(ref(O, 'messaging'), { businessId: BIZ, sendAfterSave: true, mode: 'sms', templates: {}, updatedAt: serverTimestamp() })));
await env.cleanup();
console.log(`All ${n} budget checks passed.`);
