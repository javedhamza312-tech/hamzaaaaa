// Business settings must save: the profile rules have to stay inside Firestore's 1000-expression budget.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-profile',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_p', A = 'admin_p', V = 'viewer_p', CO = 'co_owner_p', M = 'manager_p', S = 'seller_p', BIZ = 'biz_p';
const keys = ['sales', 'purchase', 'receipt', 'payment', 'contra', 'journal', 'expense', 'sales_return', 'purchase_return', 'credit_note', 'debit_note'];
// a profile with every field the app writes
const full = {
  businessId: BIZ, ownerId: O, userId: O, businessName: 'P', ownerName: '', businessLogo: '', email: 'o@t.dev', phone: '',
  website: '', address: '', city: '', country: 'Pakistan', ntn: '', strn: '', currency: 'PKR', timeZone: 'Asia/Karachi',
  language: 'en', dateFormat: 'DD-MM-YYYY', numberFormatLocale: 'en-US', exchangeRates: [], financialYearStart: '2026-07-01',
  financialYearEnd: '2027-06-30', closedThroughDate: '', taxProfile: {}, registrationDetails: {}, invoiceFooter: 'Thanks',
  defaultTerms: 'Terms', bankDetails: '', defaultTemplateId: '', enableYearPrefix: false,
  prefixes: Object.fromEntries(keys.map((k) => [k, k])), sequences: Object.fromEntries(keys.map((k) => [k, 1])),
  initialized: true, migrationVersion: 1,
};
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', BIZ), { ...full, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
  for (const [uid, role] of [[A, 'Admin'], [V, 'Viewer'], [CO, 'Owner'], [M, 'Custom Role'], [S, 'Salesperson']]) {
    await setDoc(doc(db, 'businesses', BIZ, 'members', uid), { uid, userId: uid, businessId: BIZ, role, status: 'active', permissions: { viewAccounts: true, manageBusiness: uid === M, createInvoices: uid === S } });
  }
});
const save = (uid, changes) =>
  updateDoc(doc(env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore(), 'businesses', BIZ), { ...changes, updatedAt: serverTimestamp() });
// what the Business Settings form sends
const form = (city) => ({
  businessName: 'P', ownerName: 'Owner', phone: '0300', website: 'a.pk', address: 'Road', city, country: 'Pakistan', ntn: '1',
  strn: '2', currency: 'PKR', language: 'ur', dateFormat: 'DD-MM-YYYY', numberFormatLocale: 'en-US',
  amountDecimals: 0, currencySymbol: 'Rs', inventoryValuationMethod: 'fifo',
  exchangeRates: [{ currency: 'USD', rateToBase: 278, updatedDate: '2026-12-05' }], financialYearStart: '2026-07-01',
  financialYearEnd: '2027-06-30', invoiceFooter: 'Thanks', defaultTerms: 'Terms', bankDetails: 'Bank',
});
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('owner saves the whole settings form', () => assertSucceeds(save(O, form('Lahore'))));
await t('owner saves it again with one change', () => assertSucceeds(save(O, form('Karachi'))));
await t('admin saves the whole settings form', () => assertSucceeds(save(A, form('Multan'))));
await t('co-owner saves the whole form', () => assertSucceeds(save(CO, form('Quetta'))));
await t('member given manageBusiness saves the whole form', () => assertSucceeds(save(M, form('Sialkot'))));
await t('member with manageBusiness cannot take ownership', () => assertFails(save(M, { ownerId: M })));
await t('admin cannot change the setup flag', () => assertFails(save(A, { initialized: false })));
await t('salesperson only bumps numbers', () => assertSucceeds(save(S, { sequences: { ...full.sequences, sales: 3 } })));
await t('salesperson cannot edit the profile', () => assertFails(save(S, { city: 'X' })));
await t('numbering settings save', () => assertSucceeds(save(O, { prefixes: full.prefixes, sequences: full.sequences, enableYearPrefix: true })));
await t('posting counter bump still saves', () => assertSucceeds(save(O, { sequences: { ...full.sequences, sales: 2 } })));
await t('viewer cannot change the profile', () => assertFails(save(V, { city: 'X' })));
await t('too long text is rejected', () => assertFails(save(O, { city: 'x'.repeat(61) })));
await t('wrong type is rejected', () => assertFails(save(O, { phone: 5 })));
await t('unknown field is rejected', () => assertFails(save(O, { hacked: true })));
await t('owner cannot be replaced', () => assertFails(save(O, { ownerId: V })));
for (const code of ['ar', 'hi', 'bn', 'fa', 'ps', 'sd', 'pa', 'tr', 'id', 'fr', 'es', 'zh']) await t(`language ${code} is accepted`, () => assertSucceeds(save(O, { language: code })));
await t('bad language is rejected', () => assertFails(save(O, { language: 'xx' })));
await t('display settings (decimals, symbol, stock method) can each be set and changed', async () => {
  for (const changes of [{ amountDecimals: 1 }, { amountDecimals: 2 }, { currencySymbol: 'PKR' }, { currencySymbol: '' }, { inventoryValuationMethod: 'weighted_avg' }, { inventoryValuationMethod: 'fifo' }]) {
    await assertSucceeds(save(O, changes));
  }
  await assertSucceeds(save(A, { amountDecimals: 0, currencySymbol: 'Rs' }));
});
await t('decimals other than 0, 1 or 2 are rejected', async () => {
  for (const bad of [3, -1, 1.5, '2', null]) await assertFails(save(O, { amountDecimals: bad }));
});
await t('an unknown stock method is rejected', async () => {
  for (const bad of ['lifo', 'FIFO', '', 1]) await assertFails(save(O, { inventoryValuationMethod: bad }));
});
await t('a long or non-text currency symbol is rejected', async () => {
  await assertFails(save(O, { currencySymbol: 'x'.repeat(7) }));
  await assertFails(save(O, { currencySymbol: 5 }));
});
await t('a viewer cannot change the display settings', () => assertFails(save(V, { amountDecimals: 0 })));
await env.cleanup();
console.log(`All ${n} business profile checks passed.`);
