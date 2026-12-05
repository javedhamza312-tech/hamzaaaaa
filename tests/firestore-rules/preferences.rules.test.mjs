// Message templates: only people who manage the business may change them; members may read them.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-preferences',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_m', A = 'admin_m', V = 'viewer_m', M = 'manager_m', X = 'stranger_m', BIZ = 'biz_m';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', BIZ), { businessId: BIZ, ownerId: O, userId: O, businessName: 'P', createdAt: Timestamp.now() });
  for (const [uid, role] of [[A, 'Admin'], [V, 'Viewer'], [M, 'Custom Role']]) {
    await setDoc(doc(db, 'businesses', BIZ, 'members', uid), { uid, userId: uid, businessId: BIZ, role, status: 'active', permissions: { viewAccounts: true, manageBusiness: uid === M } });
  }
});
const db = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore();
const ref = (uid, id = 'messaging') => doc(db(uid), 'businesses', BIZ, 'preferences', id);
const keys = ['invoice', 'purchase', 'estimate', 'purchaseOrder', 'receipt', 'payment', 'outstanding'];
const data = (changes = {}) => ({ businessId: BIZ, sendAfterSave: true, mode: 'whatsapp', templates: {}, updatedAt: serverTimestamp(), ...changes });
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('owner reads before anything is saved', () => assertSucceeds(getDoc(ref(O))));
await t('owner creates', () => assertSucceeds(setDoc(ref(O), data())));
await t('owner saves all seven templates at full length', () =>
  assertSucceeds(setDoc(ref(O), data({ templates: Object.fromEntries(keys.map((k) => [k, 'ا'.repeat(1000)])) }))));
await t('admin updates', () => assertSucceeds(setDoc(ref(A), data({ mode: 'sms' }))));
await t('member with manageBusiness updates', () => assertSucceeds(setDoc(ref(M), data({ mode: 'share' }))));
await t('viewer reads', () => assertSucceeds(getDoc(ref(V))));
await t('viewer cannot write', () => assertFails(setDoc(ref(V), data())));
await t('stranger cannot read', () => assertFails(getDoc(ref(X))));
await t('stranger cannot write', () => assertFails(setDoc(ref(X), data())));
await t('signed-out visitor cannot read', () => assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'businesses', BIZ, 'preferences', 'messaging'))));
await t('too long template is rejected', () => assertFails(setDoc(ref(O), data({ templates: { outstanding: 'x'.repeat(1001) } }))));
await t('unknown template is rejected', () => assertFails(setDoc(ref(O), data({ templates: { other: 'x' } }))));
await t('template that is not text is rejected', () => assertFails(setDoc(ref(O), data({ templates: { invoice: 5 } }))));
await t('unknown field is rejected', () => assertFails(setDoc(ref(O), data({ hacked: true }))));
await t('bad mode is rejected', () => assertFails(setDoc(ref(O), data({ mode: 'email' }))));
await t('wrong switch type is rejected', () => assertFails(setDoc(ref(O), data({ sendAfterSave: 'yes' }))));
await t('another business id is rejected', () => assertFails(setDoc(ref(O), data({ businessId: 'other' }))));
await t('other preference documents are refused', () => assertFails(setDoc(ref(O, 'secret'), data())));
await env.cleanup();
console.log(`All ${n} preference checks passed.`);
