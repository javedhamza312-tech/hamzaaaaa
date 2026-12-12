// Three rules for team members:
// 1. A Salesperson's sales return / credit note may reduce the invoice it is for, and nothing else.
// 2. Every role can still load everything the app listens to (read rules are not narrower than the app).
// 3. A manage-team member can give out only permissions they hold.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection, query, where, writeBatch, updateDoc, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-staff-perms',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const BIZ = 'biz_s', O = 'owner_s';

const KEYS = ['manageBusiness', 'manageTeam', 'viewAccounts', 'manageAccounts', 'manageCustomers', 'manageSuppliers',
  'viewInventory', 'manageInventory', 'viewInvoices', 'createInvoices', 'approveInvoices', 'deleteInvoices',
  'recordPayments', 'manageExpenses', 'postJournals', 'viewReports', 'viewAuditLogs', 'exportBackup'];
const perms = (...on) => Object.fromEntries(KEYS.map((k) => [k, on.includes(k)]));
const ALL = perms(...KEYS);
// The presets of src/lib/rbac.ts.
const SALES = perms('viewAccounts', 'manageCustomers', 'viewInventory', 'viewInvoices', 'createInvoices');
const BOOKS = ['viewAccounts', 'manageAccounts', 'manageCustomers', 'manageSuppliers', 'viewInventory', 'viewInvoices',
  'createInvoices', 'approveInvoices', 'recordPayments', 'manageExpenses', 'postJournals', 'viewReports', 'viewAuditLogs'];
const PRESETS = {
  Admin: ALL,
  Accountant: perms(...BOOKS, 'exportBackup'),
  Manager: perms(...BOOKS, 'manageInventory'),
  Salesperson: SALES,
  Cashier: perms('viewAccounts', 'manageCustomers', 'viewInventory', 'viewInvoices', 'createInvoices', 'recordPayments', 'manageExpenses'),
  'Inventory Manager': perms('viewAccounts', 'manageSuppliers', 'viewInventory', 'manageInventory', 'viewReports'),
  Viewer: perms('viewAccounts', 'viewInventory', 'viewInvoices', 'viewReports'),
  'Custom Role': perms('viewAccounts', 'viewInvoices'),
};
const HR = perms('manageTeam', 'viewAccounts', 'viewInvoices', 'viewInventory');

const stored = (uid, role, permissions, extra = {}) => ({
  uid, userId: uid, businessId: BIZ, email: `${uid}@t.dev`, displayName: uid, role, customRoleName: '',
  permissions, status: 'active', invitedBy: O, createdAt: new Date(), updatedAt: new Date(), ...extra,
});
const invoice = (id, extra = {}) => ({
  id, userId: O, businessId: BIZ, voucherType: 'sales', voucherNumber: id, date: '2026-11-29', partyAccountId: 'acc_party',
  partyName: 'Party', grandTotal: 500, paidAmount: 200, remainingAmount: 300, status: 'partial', workflowStatus: 'partial',
  createdAt: new Date(), updatedAt: new Date(), ...extra,
});

await env.clearFirestore();
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  const put = (path, data) => setDoc(doc(db, path), data);
  await put(`businesses/${BIZ}`, {
    businessId: BIZ, ownerId: O, userId: O, businessName: 'S', currency: 'PKR', language: 'en', initialized: true,
    sequences: { sales: 1, sales_return: 1 }, createdAt: new Date(), updatedAt: new Date(),
  });
  await put(`businesses/${BIZ}/members/${O}`, stored(O, 'Owner', ALL));
  for (const [role, p] of Object.entries(PRESETS)) await put(`businesses/${BIZ}/members/u_${role.replace(' ', '')}`, stored(`u_${role.replace(' ', '')}`, role, p));
  await put(`businesses/${BIZ}/members/hr`, stored('hr', 'Custom Role', HR));
  // Holds everything without being the owner or an Admin: the longest path through the grant check.
  await put(`businesses/${BIZ}/members/full`, stored('full', 'Custom Role', ALL));
  await put(`businesses/${BIZ}/members/rich`, stored('rich', 'Custom Role', ALL));
  await put(`businesses/${BIZ}/members/off_rich`, stored('off_rich', 'Custom Role', ALL, { status: 'suspended' }));
  await put(`businesses/${BIZ}/members/gone`, stored('gone', 'Salesperson', SALES, { status: 'suspended' }));
  await put(`businesses/${BIZ}/members/off_acc`, stored('off_acc', 'Accountant', PRESETS.Accountant, { status: 'suspended' }));
  // Older record: only some keys in the permission map.
  await put(`businesses/${BIZ}/members/old`, stored('old', 'Custom Role', { createInvoices: true }));
  await put(`businesses/${BIZ}/products/p1`, {
    id: 'p1', userId: O, businessId: BIZ, name: 'Widget', unit: 'Pcs', purchaseRate: 50, saleRate: 80,
    openingStock: 0, currentStock: 5, minStock: 0, createdAt: new Date(), updatedAt: new Date(),
  });
  for (let i = 1; i <= 8; i++) await put(`businesses/${BIZ}/vouchers/inv${i}`, invoice(`inv${i}`));
  await put(`businesses/${BIZ}/vouchers/bill`, invoice('bill', { voucherType: 'purchase' }));
  await put(`businesses/${BIZ}/vouchers/oldret`, invoice('oldret', { voucherType: 'sales_return', linkedVoucherId: 'inv1', status: 'posted' }));
  await put(`businesses/${BIZ}/vouchers/draftret`, invoice('draftret', {
    userId: 'u_Salesperson', voucherType: 'sales_return', linkedVoucherId: 'inv3', grandTotal: 100, paidAmount: 0,
    remainingAmount: 100, status: 'draft', workflowStatus: 'draft', isDraft: true,
  }));
});

const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore();
let n = 0;
const t = async (name, fn) => {
  try { await fn(); } catch (e) { console.error('FAIL: ' + name); throw e; }
  n++;
  console.log('PASS: ' + name);
};

// ---------------- 1. Sales return against an invoice with a balance ----------------
const ret = (uid, id, linked, total, extra = {}) => ({
  id, userId: uid, businessId: BIZ, voucherType: 'sales_return', voucherNumber: id, date: '2026-11-29', partyAccountId: 'acc_party',
  partyName: 'Party', linkedVoucherId: linked, grandTotal: total, paidAmount: 0, remainingAmount: total, status: 'posted',
  workflowStatus: 'issued', isDraft: false, returnStock: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
});
const settle = (retId, paid, rest, extra = {}) => ({
  paidAmount: paid, remainingAmount: rest, status: rest <= 0.001 ? 'paid' : 'partial', workflowStatus: rest <= 0.001 ? 'paid' : 'partial',
  settledByVoucherId: retId, updatedAt: serverTimestamp(), ...extra,
});
/** The return and the invoice change, in one write. */
const post = (uid, retId, linked, total, change, retExtra) => {
  const db = as(uid);
  const b = writeBatch(db);
  b.set(doc(db, `businesses/${BIZ}/vouchers/${retId}`), ret(uid, retId, linked, total, retExtra));
  b.update(doc(db, `businesses/${BIZ}/vouchers/${linked}`), change);
  return b.commit();
};

/** Everything postVoucher() writes for a sales return with one item. */
const full = (uid, retId, type, linked) => {
  const db = as(uid);
  const b = writeBatch(db);
  const at = (p) => doc(db, `businesses/${BIZ}/${p}`);
  b.set(at(`vouchers/${retId}`), ret(uid, retId, linked, 160, { voucherType: type }));
  b.set(at(`invoiceItems/itm_${retId}`), {
    id: `itm_${retId}`, userId: uid, businessId: BIZ, voucherId: retId, voucherNumber: retId, productId: 'p1', name: 'Widget',
    itemType: 'product', unit: 'Pcs', quantity: 2, rate: 80, discountAmount: 0, taxRate: 0, taxAmount: 0, lineTotal: 160, createdAt: serverTimestamp(),
  });
  const je = (i, accountId, accountCategory, debit, credit) => b.set(at(`journalEntries/jr_${retId}_${i}`), {
    id: `jr_${retId}_${i}`, userId: uid, businessId: BIZ, voucherId: retId, voucherNumber: retId, voucherType: type, date: '2026-11-29',
    accountId, accountName: accountId, accountCategory, debit, credit, createdAt: serverTimestamp(),
  });
  je(1, 'sys_sales', 'Income Accounts', 160, 0);
  je(2, 'acc_party', 'Customers', 0, 160);
  je(3, 'sys_inventory', 'Assets', 100, 0);
  je(4, 'sys_cogs', 'Expense Accounts', 0, 100);
  b.set(at(`stockMovements/stk_${retId}`), {
    id: `stk_${retId}`, userId: uid, businessId: BIZ, productId: 'p1', productName: 'Widget', movementType: 'sales_return',
    quantity: 2, rate: 80, voucherId: retId, voucherNumber: retId, date: '2026-11-29', createdAt: serverTimestamp(),
  });
  b.update(at('products/p1'), { currentStock: 7, updatedAt: serverTimestamp() });
  b.update(at(`vouchers/${linked}`), settle(retId, 360, 140));
  b.update(doc(db, 'businesses', BIZ), { sequences: { sales: 1, sales_return: 2 }, updatedAt: serverTimestamp() });
  b.set(at(`auditLogs/log_${retId}`), {
    id: `log_${retId}`, userId: uid, businessId: BIZ, action: 'POST_SALES_RETURN', entityType: 'Voucher', entityId: retId,
    summary: 'Posted return', createdAt: serverTimestamp(),
  });
  return b.commit();
};

await t('Salesperson posts a full sales return against an invoice with a balance', () =>
  assertSucceeds(full('u_Salesperson', 'sr1', 'sales_return', 'inv1')));
await t('Salesperson posts a full credit note against an invoice with a balance', () =>
  assertSucceeds(full('u_Salesperson', 'cn1', 'credit_note', 'inv2')));
await t('a second return clears the rest of the invoice (larger than the balance)', () =>
  assertSucceeds(post('u_Salesperson', 'sr2', 'inv1', 1000, settle('sr2', 500, 0))));
await t('an older member record with only createInvoices can do it too', () =>
  assertSucceeds(post('old', 'sr3', 'inv4', 100, settle('sr3', 300, 200))));
await t('a draft return issued now settles its invoice', () => {
  const db = as('u_Salesperson');
  const b = writeBatch(db);
  b.update(doc(db, `businesses/${BIZ}/vouchers/draftret`), { status: 'posted', workflowStatus: 'issued', isDraft: false, updatedAt: serverTimestamp() });
  b.update(doc(db, `businesses/${BIZ}/vouchers/inv3`), settle('draftret', 300, 200));
  return assertSucceeds(b.commit());
});

const invDoc = (uid, id) => doc(as(uid), `businesses/${BIZ}/vouchers/${id}`);
await t('the invoice cannot be changed without a return', () =>
  assertFails(updateDoc(invDoc('u_Salesperson', 'inv5'), settle('nothing', 500, 0))));
await t('nor without naming one', () =>
  assertFails(updateDoc(invDoc('u_Salesperson', 'inv5'), { paidAmount: 500, remainingAmount: 0, status: 'paid', updatedAt: serverTimestamp() })));
await t('an already posted return cannot be used again', () =>
  assertFails(updateDoc(invDoc('u_Salesperson', 'inv1'), settle('oldret', 500, 0))));
await t('a return for another invoice does not count', async () => {
  const db = as('u_Salesperson');
  const b = writeBatch(db);
  b.set(doc(db, `businesses/${BIZ}/vouchers/sr4`), ret('u_Salesperson', 'sr4', 'inv6', 100));
  b.update(doc(db, `businesses/${BIZ}/vouchers/inv5`), settle('sr4', 300, 200));
  await assertFails(b.commit());
});
const denied = (name, change, retExtra, uid = 'u_Salesperson', total = 100) =>
  t(name, () => assertFails(post(uid, `bad${n}`, 'inv5', total, change(`bad${n}`), retExtra)));
await denied('more than the return amount cannot be taken off', (r) => settle(r, 500, 0));
await denied('the paid amount cannot be raised alone', (r) => settle(r, 500, 200));
await denied('status must match the balance', (r) => settle(r, 300, 200, { status: 'paid', workflowStatus: 'paid' }));
await denied('the invoice total cannot change with it', (r) => settle(r, 300, 200, { grandTotal: 300 }));
await denied('nor any other field', (r) => settle(r, 300, 200, { narration: 'changed' }));
await denied('a draft return does not count', (r) => settle(r, 300, 200), { status: 'draft' });
await denied('another voucher type does not count', (r) => settle(r, 300, 200), { voucherType: 'receipt' });
await denied('a return of another customer does not count', (r) => settle(r, 300, 200), { partyAccountId: 'acc_other' });
for (const uid of ['u_Viewer', 'u_InventoryManager', 'gone']) {
  await denied(`${uid} cannot do it`, (r) => settle(r, 300, 200), undefined, uid);
}
await t('a purchase bill is not reduced this way', () =>
  assertFails(post('u_Salesperson', 'sr5', 'bill', 100, settle('sr5', 300, 200))));
await t('the invoice can still be marked paid afterwards by someone who records payments', () =>
  assertSucceeds(updateDoc(invDoc('u_Cashier', 'inv2'), { paidAmount: 500, remainingAmount: 0, status: 'paid', workflowStatus: 'paid', updatedAt: serverTimestamp() })));
await t('and by the owner', () =>
  assertSucceeds(updateDoc(invDoc(O, 'inv4'), { dueDate: '2026-12-31', updatedAt: serverTimestamp() })));
await t('a return without the new field still works for someone who records payments', async () => {
  const { settledByVoucherId, ...plain } = settle('x', 300, 200);
  await assertSucceeds(post('u_Cashier', 'sr6', 'inv6', 100, plain));
});

// ---------------- 2. What the app loads on every sign-in ----------------
const LISTENED = ['accounts', 'customers', 'suppliers', 'warehouses', 'expenses', 'taxProfiles', 'taxRates', 'categories',
  'products', 'vouchers', 'proformaInvoices', 'quotations', 'estimates', 'deliveryChallans', 'salesOrders', 'purchaseOrders',
  'recurringInvoices', 'installmentPlans', 'invoiceTemplates', 'payments', 'journalEntries', 'stockMovements', 'members'];
const loadAll = (uid) => {
  const db = as(uid);
  return Promise.all([
    ...LISTENED.map((c) => getDocs(query(collection(db, 'businesses', BIZ, c), where('businessId', '==', BIZ)))),
    getDoc(doc(db, 'businesses', BIZ)),
    getDoc(doc(db, 'businesses', BIZ, 'preferences', 'messaging')),
    getDoc(doc(db, 'businesses', BIZ, 'preferences', 'budgets')),
  ]);
};
for (const uid of [O, ...Object.keys(PRESETS).map((r) => `u_${r.replace(' ', '')}`), 'hr', 'old']) {
  await t(`${uid} can load everything the app listens to`, () => assertSucceeds(loadAll(uid)));
}
await t('a suspended member cannot read vouchers', () =>
  assertFails(getDocs(query(collection(as('gone'), 'businesses', BIZ, 'vouchers'), where('businessId', '==', BIZ)))));

// ---------------- 3. Manage-team cannot give out what it does not hold ----------------
const invite = (by, id, permissions, role = 'Custom Role', extra = {}) => ({
  id, businessId: BIZ, businessName: 'S', ownerId: O, inviteeEmail: `${id}@t.dev`, role, customRoleName: '', permissions,
  status: 'pending', invitedBy: by, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
});
const sendInvite = (by, id, permissions, role) => setDoc(doc(as(by), 'businessInvites', id), invite(by, id, permissions, role));
const newMember = (by, uid, permissions) => setDoc(doc(as(by), `businesses/${BIZ}/members/${uid}`), {
  ...stored(uid, 'Custom Role', permissions), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
});
const change = (by, uid, patch) => updateDoc(doc(as(by), `businesses/${BIZ}/members/${uid}`), { ...patch, updatedAt: serverTimestamp() });

await t('owner can invite with every permission', () => assertSucceeds(sendInvite(O, 'i_all', ALL)));
await t('an Admin member can invite with every permission', () => assertSucceeds(sendInvite('u_Admin', 'i_admin', ALL)));
await t('manage-team member can invite with permissions they hold', () =>
  assertSucceeds(sendInvite('hr', 'i_ok', PRESETS.Viewer && perms('viewAccounts', 'viewInvoices', 'viewInventory'), 'Viewer')));
await t('and with a partial permission map', () => assertSucceeds(sendInvite('hr', 'i_part', { viewAccounts: true })));
for (const k of KEYS.filter((k) => !HR[k])) {
  await t(`manage-team member cannot invite with ${k}`, () => assertFails(sendInvite('hr', `i_${k}`, perms('viewAccounts', k))));
}
await t('manage-team member can add a member with held permissions', () =>
  assertSucceeds(newMember('hr', 'n1', perms('viewInvoices', 'manageTeam'))));
await t('manage-team member cannot add a member with more', () =>
  assertFails(newMember('hr', 'n2', perms('viewInvoices', 'deleteInvoices'))));
await t('manage-team member cannot raise someone else', () =>
  assertFails(change('hr', 'n1', { permissions: perms('viewInvoices', 'recordPayments') })));
await t('manage-team member cannot raise themselves', () =>
  assertFails(change('hr', 'hr', { permissions: ALL })));
await t('manage-team member can change held permissions', () =>
  assertSucceeds(change('hr', 'n1', { permissions: perms('viewAccounts') })));
await t('manage-team member can edit someone who already has more, keeping it', () =>
  assertSucceeds(change('hr', 'u_Salesperson', { permissions: SALES, customRoleName: 'Counter' })));
await t('manage-team member can take permissions away', () =>
  assertSucceeds(change('hr', 'u_Cashier', { permissions: perms('viewInvoices', 'createInvoices') })));
await t('manage-team member can suspend someone who has more', () =>
  assertSucceeds(change('hr', 'u_Accountant', { status: 'suspended' })));
await t('manage-team member cannot bring back a member with more', () =>
  assertFails(change('hr', 'off_acc', { status: 'active' })));
await t('owner can bring them back', () => assertSucceeds(change(O, 'off_acc', { status: 'active' })));
await t('owner can raise a member', () => assertSucceeds(change(O, 'n1', { permissions: ALL })));
await t('an Admin member can raise a member', () => assertSucceeds(change('u_Admin', 'old', { permissions: ALL })));
await t('a custom member holding everything can invite with everything', () => assertSucceeds(sendInvite('full', 'i_full', ALL)));
await t('and add such a member', () => assertSucceeds(newMember('full', 'n3', ALL)));
await t('and bring one back', () => assertSucceeds(change('full', 'off_rich', { status: 'active' })));
await t('manage-team member can rename someone who holds everything', () =>
  assertSucceeds(change('hr', 'rich', { customRoleName: 'Deputy' })));
await t('and lower them', () => assertSucceeds(change('hr', 'rich', { permissions: perms('viewReports', 'deleteInvoices') })));
await t('but not add to what they have', () =>
  assertFails(change('hr', 'rich', { permissions: perms('viewReports', 'deleteInvoices', 'exportBackup') })));
await t('invited person accepts and gets exactly the invited permissions', async () => {
  const db = env.authenticatedContext('joiner', { email: 'i_ok@t.dev', email_verified: true }).firestore();
  const p = perms('viewAccounts', 'viewInvoices', 'viewInventory');
  const b = writeBatch(db);
  b.set(doc(db, `businesses/${BIZ}/members/joiner`), {
    ...stored('joiner', 'Viewer', p, { email: 'i_ok@t.dev', invitedBy: 'hr', inviteId: 'i_ok' }),
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  b.update(doc(db, 'businessInvites', 'i_ok'), { status: 'accepted', updatedAt: serverTimestamp() });
  await assertSucceeds(b.commit());
});

// ---------------- Logo, stamp and signature shared between devices ----------------
const branding = (uid) => doc(as(uid), `businesses/${BIZ}/preferences/branding`);
/** The merge brandingSync writes: only the items that changed. */
const saveBranding = (uid, patch) => setDoc(branding(uid), { businessId: BIZ, updatedAt: serverTimestamp(), ...patch }, { merge: true });
await t('a member who makes bills may look before anything is saved', () => assertSucceeds(getDoc(branding('u_Salesperson'))));
await t('owner saves a logo', () => assertSucceeds(saveBranding(O, { logo: 'data:image/png;base64,' + 'A'.repeat(1000), logoAt: Date.now() })));
await t('an Admin member adds a signature and name', () =>
  assertSucceeds(saveBranding('u_Admin', { signature: 'data:x', signatureAt: 1, signatory: 'Ali', signatoryAt: 0 })));
await t('an item can be removed', () => assertSucceeds(saveBranding(O, { stamp: '', stampAt: Date.now() })));
await t('the largest item the app uploads is accepted', () => assertSucceeds(saveBranding(O, { stamp: 'A'.repeat(200000), stampAt: 2 })));
await t('a larger one is refused', () => assertFails(saveBranding(O, { stamp: 'A'.repeat(200001), stampAt: 3 })));
await t('an unknown field is refused', () => assertFails(saveBranding(O, { banner: 'x' })));
await t('a picture that is not text is refused', () => assertFails(saveBranding(O, { logo: 5, logoAt: 1 })));
await t('a change time that is not a number is refused', () => assertFails(saveBranding(O, { logo: 'x', logoAt: 'now' })));
await t('another business id is refused', () => assertFails(saveBranding(O, { businessId: 'biz_other' })));
for (const uid of ['u_Accountant', 'u_Manager', 'u_Salesperson', 'u_Cashier', 'u_Viewer', 'hr', 'gone']) {
  await t(`${uid} cannot change the branding`, () => assertFails(saveBranding(uid, { signatory: 'x', signatoryAt: 9 })));
}
for (const uid of [O, 'u_Manager', 'u_Salesperson', 'u_Cashier']) {
  await t(`${uid} can read the branding`, () => assertSucceeds(getDoc(branding(uid))));
}
await t('a suspended member cannot read it', () => assertFails(getDoc(branding('gone'))));
await t('someone outside the business cannot read it', () => assertFails(getDoc(branding('stranger'))));

await env.cleanup();
console.log(`All ${n} staff permission checks passed.`);
