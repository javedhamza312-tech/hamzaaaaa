// Security hardening: each closed hole, next to the everyday flows that must keep working.
// Books are closed through 2026-06-30.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-hardening',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
await env.clearFirestore();

const BIZ = 'biz_h';
const OPEN = '2026-11-29', CLOSED = '2026-06-01';
const O = 'owner_h', ADM = 'admin_h', ACC = 'acc_h', CA = 'cashier_h', SP = 'sales_h', EX = 'expense_h', NEW = 'invitee_h';

const KEYS = ['manageBusiness', 'manageTeam', 'viewAccounts', 'manageAccounts', 'manageCustomers', 'manageSuppliers',
  'viewInventory', 'manageInventory', 'viewInvoices', 'createInvoices', 'approveInvoices', 'deleteInvoices',
  'recordPayments', 'manageExpenses', 'postJournals', 'viewReports', 'viewAuditLogs', 'exportBackup'];
const perms = (...on) => Object.fromEntries(KEYS.map((k) => [k, on.includes(k)]));
const MEMBERS = {
  [ADM]: ['Admin', perms(...KEYS)],
  [ACC]: ['Accountant', perms('viewAccounts', 'manageAccounts', 'manageCustomers', 'manageSuppliers', 'viewInventory', 'viewInvoices',
    'createInvoices', 'approveInvoices', 'recordPayments', 'manageExpenses', 'postJournals', 'viewReports', 'viewAuditLogs', 'exportBackup')],
  [CA]: ['Cashier', perms('viewAccounts', 'manageCustomers', 'viewInventory', 'viewInvoices', 'createInvoices', 'recordPayments', 'manageExpenses')],
  [SP]: ['Salesperson', perms('viewAccounts', 'manageCustomers', 'viewInventory', 'viewInvoices', 'createInvoices')],
  // The last permission in the rules' hasPerm chain: the most expensive member to evaluate.
  [EX]: ['Custom Role', perms('manageExpenses')],
};

const dbs = new Map();
const db = (uid) => {
  if (!dbs.has(uid)) dbs.set(uid, env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore());
  return dbs.get(uid);
};
const ref = (uid, ...path) => doc(db(uid), 'businesses', BIZ, ...path);

const voucher = (uid, id, extra = {}) => ({
  id, userId: uid, businessId: BIZ, voucherType: 'sales', voucherNumber: id, date: OPEN, partyAccountId: 'acc_party', partyName: 'Party',
  grandTotal: 100, paidAmount: 0, remainingAmount: 100, status: 'unpaid', workflowStatus: 'issued', isDraft: false,
  createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
});
const line = (uid, id, voucherId, extra = {}) => ({
  id, userId: uid, businessId: BIZ, voucherId, voucherNumber: voucherId, voucherType: 'sales', date: OPEN, accountId: 'acc_party',
  accountName: 'Party', accountCategory: 'Customers', debit: 100, credit: 0, narration: 'x', createdAt: serverTimestamp(), ...extra,
});
const expense = (uid, id, extra = {}) => ({
  id, userId: uid, businessId: BIZ, voucherId: '', voucherNumber: '', expenseAccountId: 'acc_exp', expenseAccountName: 'Rent',
  paymentAccountId: 'sys_cash', paymentAccountName: 'Cash', category: 'Rent', date: OPEN, amount: 50, status: 'paid',
  createdBy: uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
});
const movement = (uid, id, extra = {}) => ({
  id, userId: uid, businessId: BIZ, productId: 'p1', productName: 'Widget', movementType: 'sale', quantity: 1, rate: 5,
  voucherId: 'v_open', voucherNumber: 'v_open', date: OPEN, createdAt: serverTimestamp(), ...extra,
});

const invite = (id) => ({
  id, businessId: BIZ, businessName: 'H', ownerId: O, inviteeEmail: `${NEW}@t.dev`, inviteeName: '', role: 'Salesperson',
  customRoleName: '', permissions: MEMBERS[SP][1], status: 'pending', invitedBy: O, createdAt: new Date(), updatedAt: new Date(),
});

await env.withSecurityRulesDisabled(async (ctx) => {
  const a = ctx.firestore();
  const seed = (path, data) => setDoc(doc(a, ...path.split('/')), data);
  await seed(`businesses/${BIZ}`, {
    businessId: BIZ, ownerId: O, userId: O, businessName: 'H', currency: 'PKR', language: 'en', initialized: true,
    closedThroughDate: '2026-06-30', createdAt: new Date(), updatedAt: new Date(),
  });
  for (const [uid, [role, p]] of Object.entries(MEMBERS)) {
    await seed(`businesses/${BIZ}/members/${uid}`, {
      uid, userId: uid, businessId: BIZ, email: `${uid}@t.dev`, displayName: uid, role, permissions: p, status: 'active',
      createdAt: new Date(), updatedAt: new Date(),
    });
  }
  const old = { createdAt: new Date(), updatedAt: new Date() };
  await seed(`businesses/${BIZ}/products/p1`, { id: 'p1', userId: O, businessId: BIZ, name: 'Widget' });
  for (const [id, extra] of [
    ['v_open', {}],
    ['v_edit', {}],
    ['v_closed', { date: CLOSED }],
    ['v_closed_draft', { date: CLOSED, status: 'draft', workflowStatus: 'draft', isDraft: true }],
    ['v_closed_draft2', { date: CLOSED, status: 'draft', workflowStatus: 'draft', isDraft: true }],
    ['v_open_draft', { status: 'draft', workflowStatus: 'draft', isDraft: true }],
  ]) await seed(`businesses/${BIZ}/vouchers/${id}`, { ...voucher(O, id), ...old, ...extra });
  await seed(`businesses/${BIZ}/expenses/x_old`, { ...expense(O, 'x_old', { date: CLOSED }), ...old });
  await seed(`businesses/${BIZ}/expenses/x_wait`, { ...expense(O, 'x_wait', { date: CLOSED, status: 'pending' }), ...old });
  await seed(`businesses/${BIZ}/stockMovements/m_old`, { ...movement(O, 'm_old', { date: CLOSED }), createdAt: new Date() });
  await seed(`businesses/${BIZ}/stockMovements/m_opening`, { ...movement(O, 'm_opening', { date: CLOSED, movementType: 'in', voucherId: '', voucherNumber: 'OPENING' }), createdAt: new Date() });
  await seed(`businesses/${BIZ}/accounts/sys_bank`, {
    id: 'sys_bank', userId: O, businessId: BIZ, name: 'Bank', category: 'Bank Accounts', openingBalance: 0, openingType: 'Dr',
    isSystem: true, systemCode: 'BANK_MAIN', ...old,
  });
  await seed(`users/${NEW}`, { uid: NEW, displayName: 'N', email: `${NEW}@t.dev`, accountStatus: 'active', ...old });
  await seed('businessInvites/inv_h', invite('inv_h'));
});

let n = 0;
const t = async (name, fn) => {
  try { await fn(); } catch (e) { console.error('FAIL: ' + name); throw e; }
  n++; console.log('PASS: ' + name);
};
const batchOf = (uid, build) => {
  const b = writeBatch(db(uid));
  build(b, (...path) => ref(uid, ...path));
  return b.commit();
};
const post = (uid, id, extra = {}, date = OPEN) => batchOf(uid, (b, r) => {
  b.set(r('vouchers', id), voucher(uid, id, { date, ...extra }));
  b.set(r('journalEntries', `${id}_1`), line(uid, `${id}_1`, id, { date }));
  b.set(r('journalEntries', `${id}_2`), line(uid, `${id}_2`, id, { date, debit: 0, credit: 100 }));
});

// ---- Journal lines only travel with their voucher ----
for (const uid of [SP, EX]) {
  await t(`${uid}: cannot slip a lone line onto an existing voucher`, () =>
    assertFails(setDoc(ref(uid, 'journalEntries', `lone_${uid}`), line(uid, `lone_${uid}`, 'v_open'))));
}
for (const uid of [O, ADM, ACC, CA, SP, EX]) {
  await t(`${uid}: posts a voucher with its lines`, () => assertSucceeds(post(uid, `post_${uid}`)));
}
await t('expense-only member records a paid expense (voucher, lines, expense)', () =>
  assertSucceeds(batchOf(EX, (b, r) => {
    b.set(r('vouchers', 'v_exp'), voucher(EX, 'v_exp', { voucherType: 'payment', status: 'posted' }));
    b.set(r('journalEntries', 'je_exp1'), line(EX, 'je_exp1', 'v_exp'));
    b.set(r('journalEntries', 'je_exp2'), line(EX, 'je_exp2', 'v_exp', { debit: 0, credit: 100 }));
    b.set(r('expenses', 'x_new'), expense(EX, 'x_new', { voucherId: 'v_exp' }));
    b.set(r('auditLogs', 'log_exp'), { id: 'log_exp', userId: EX, businessId: BIZ, action: 'RECORD_EXPENSE', entityType: 'Expense', entityId: 'x_new', summary: 's', createdAt: serverTimestamp() });
  })));
await t('cashier records a payment (receipt, lines, invoice update)', () =>
  assertSucceeds(batchOf(CA, (b, r) => {
    b.set(r('vouchers', 'rec1'), voucher(CA, 'rec1', { voucherType: 'receipt', status: 'posted', paidAmount: 100, remainingAmount: 0 }));
    b.set(r('journalEntries', 'rec1_1'), line(CA, 'rec1_1', 'rec1'));
    b.set(r('journalEntries', 'rec1_2'), line(CA, 'rec1_2', 'rec1', { debit: 0, credit: 100 }));
    b.update(r('vouchers', 'v_open'), { paidAmount: 50, remainingAmount: 50, status: 'partial', workflowStatus: 'partial', updatedAt: serverTimestamp() });
  })));
await t('cashier edits an entry: old one cancelled and reversed, new one posted, in one write', () =>
  assertSucceeds(batchOf(CA, (b, r) => {
    b.update(r('vouchers', 'v_edit'), { status: 'cancelled', workflowStatus: 'cancelled', remainingAmount: 0, cancelledReason: 'Edited', updatedAt: serverTimestamp() });
    b.set(r('journalEntries', 'rv1'), line(CA, 'rv1', 'v_edit', { debit: 0, credit: 100 }));
    b.set(r('journalEntries', 'rv2'), line(CA, 'rv2', 'v_edit'));
    b.set(r('vouchers', 'v_new'), voucher(CA, 'v_new'));
    b.set(r('journalEntries', 'nw1'), line(CA, 'nw1', 'v_new'));
    b.set(r('journalEntries', 'nw2'), line(CA, 'nw2', 'v_new', { debit: 0, credit: 100 }));
  })));
await t('accountant restores a line of an existing voucher from a backup', () =>
  assertSucceeds(setDoc(ref(ACC, 'journalEntries', 'restored'), line(ACC, 'restored', 'v_open'))));

// ---- Closed year: vouchers ----
await t('salesperson cannot add an issued voucher inside the closed year', () =>
  assertFails(setDoc(ref(SP, 'vouchers', 'back1'), voucher(SP, 'back1', { date: CLOSED }))));
await t('a draft dated inside the closed year can still be saved', () =>
  assertSucceeds(setDoc(ref(SP, 'vouchers', 'back_draft'), voucher(SP, 'back_draft', { date: CLOSED, status: 'draft', workflowStatus: 'draft', isDraft: true }))));
await t('that draft can be cancelled', () =>
  assertSucceeds(updateDoc(ref(ADM, 'vouchers', 'v_closed_draft2'), { status: 'cancelled', workflowStatus: 'cancelled', remainingAmount: 0, cancelledReason: 'no', updatedAt: serverTimestamp() })));
await t('a closed-year draft cannot be issued with its old date', () =>
  assertFails(updateDoc(ref(SP, 'vouchers', 'v_closed_draft'), { status: 'unpaid', workflowStatus: 'issued', isDraft: false, updatedAt: serverTimestamp() })));
await t('a closed-year draft can be issued with a new date', () =>
  assertSucceeds(updateDoc(ref(SP, 'vouchers', 'v_closed_draft'), { date: OPEN, status: 'unpaid', workflowStatus: 'issued', isDraft: false, updatedAt: serverTimestamp() })));
await t('an open draft can be issued', () =>
  assertSucceeds(updateDoc(ref(SP, 'vouchers', 'v_open_draft'), { status: 'unpaid', workflowStatus: 'issued', isDraft: false, updatedAt: serverTimestamp() })));
await t('old invoice: paid mark still works', () =>
  assertSucceeds(updateDoc(ref(CA, 'vouchers', 'v_closed'), { status: 'paid', workflowStatus: 'paid', updatedAt: serverTimestamp() })));
await t('old invoice: payment amounts, due date and cheque status still work', () =>
  assertSucceeds(updateDoc(ref(CA, 'vouchers', 'v_closed'), { paidAmount: 100, remainingAmount: 0, dueDate: OPEN, chequeStatus: 'cleared', updatedAt: serverTimestamp() })));
await t('old invoice cannot be cancelled', () =>
  assertFails(updateDoc(ref(ADM, 'vouchers', 'v_closed'), { status: 'cancelled', workflowStatus: 'cancelled', updatedAt: serverTimestamp() })));
await t('an issued entry cannot be turned back into a draft', () =>
  assertFails(updateDoc(ref(CA, 'vouchers', 'v_open'), { status: 'draft', updatedAt: serverTimestamp() })));
await t('accountant restores a closed-year voucher from a backup', () =>
  assertSucceeds(setDoc(ref(ACC, 'vouchers', 'restored_old'), voucher(ACC, 'restored_old', { date: CLOSED }))));
await t('year-end close dated after the last close posts', () => assertSucceeds(post(O, 'yec', { voucherType: 'journal', status: 'posted' }, '2026-07-31')));

// ---- Closed year: expenses ----
await t('a paid expense cannot be added inside the closed year', () =>
  assertFails(setDoc(ref(EX, 'expenses', 'x_back'), expense(EX, 'x_back', { date: CLOSED }))));
await t('a waiting expense can be dated inside the closed year (recurring ones are)', () =>
  assertSucceeds(setDoc(ref(EX, 'expenses', 'x_back_wait'), expense(EX, 'x_back_wait', { date: CLOSED, status: 'pending' }))));
await t('an old waiting expense can still be approved', () =>
  assertSucceeds(updateDoc(ref(EX, 'expenses', 'x_wait'), { status: 'approved', updatedAt: serverTimestamp() })));
await t('the amount of a closed-year expense cannot be changed', () =>
  assertFails(updateDoc(ref(ADM, 'expenses', 'x_old'), { amount: 9999, updatedAt: serverTimestamp() })));
await t('a closed-year expense cannot be deleted', () => assertFails(deleteDoc(ref(ADM, 'expenses', 'x_old'))));
await t('an open expense can be deleted', () => assertSucceeds(deleteDoc(ref(ADM, 'expenses', 'x_new'))));

// ---- Closed year: stock ----
await t('a stock movement cannot be added inside the closed year', () =>
  assertFails(setDoc(ref(SP, 'stockMovements', 'm_back'), movement(SP, 'm_back', { date: CLOSED }))));
await t('an open-dated stock movement is added', () =>
  assertSucceeds(setDoc(ref(SP, 'stockMovements', 'm_now'), movement(SP, 'm_now'))));
await t('opening stock is allowed on any date', () =>
  assertSucceeds(setDoc(ref(ADM, 'stockMovements', 'm_open2'), movement(ADM, 'm_open2', { date: CLOSED, movementType: 'in', voucherId: '', voucherNumber: 'OPENING' }))));
await t('a closed-year stock movement cannot be deleted', () => assertFails(deleteDoc(ref(ADM, 'stockMovements', 'm_old'))));
await t('opening stock goes with its product', () => assertSucceeds(deleteDoc(ref(ADM, 'stockMovements', 'm_opening'))));
await t('reset still works: open the books, then delete old records', async () => {
  await assertSucceeds(updateDoc(doc(db(O), 'businesses', BIZ), { closedThroughDate: '', updatedAt: serverTimestamp() }));
  await assertSucceeds(batchOf(O, (b, r) => { b.delete(r('expenses', 'x_old')); b.delete(r('stockMovements', 'm_old')); }));
});

// ---- Invitations ----
const memberDoc = (inviteId) => ({
  uid: NEW, userId: NEW, businessId: BIZ, email: `${NEW}@t.dev`, displayName: 'N', role: 'Salesperson', customRoleName: '',
  permissions: MEMBERS[SP][1], status: 'active', invitedBy: O, inviteId, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
});
// The batch acceptBusinessInvitation() writes, without the business read that comes before it in the app.
const accept = (inviteId) => {
  const a = db(NEW);
  const b = writeBatch(a);
  b.set(doc(a, 'businesses', BIZ, 'members', NEW), memberDoc(inviteId));
  b.set(doc(a, 'users', NEW, 'businessMemberships', BIZ), {
    businessId: BIZ, userId: NEW, businessName: 'H', ownerId: O, role: 'Salesperson', customRoleName: '', status: 'active',
    currency: 'PKR', country: '', businessLogo: '', joinedAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  b.update(doc(a, 'businessInvites', inviteId), { status: 'accepted', updatedAt: serverTimestamp() });
  b.update(doc(a, 'users', NEW), { activeBusinessId: BIZ, updatedAt: serverTimestamp() });
  return b.commit();
};
await t('an invitee cannot join and leave the invitation unused', () =>
  assertFails(setDoc(ref(NEW, 'members', NEW), memberDoc('inv_h'))));
await t('known limit: an invitee cannot read the business before joining', () =>
  assertFails(getDoc(doc(db(NEW), 'businesses', BIZ))));
await t('accepting an invitation works', () => assertSucceeds(accept('inv_h')));
await t('after removal the used invitation cannot bring them back', async () => {
  await assertSucceeds(batchOf(ADM, (b, r) => { b.delete(r('members', NEW)); b.delete(doc(db(ADM), 'users', NEW, 'businessMemberships', BIZ)); }));
  await assertFails(accept('inv_h'));
  await assertFails(setDoc(ref(NEW, 'members', NEW), memberDoc('inv_h')));
});

// ---- Left as they were, because the screens offer them ----
await t('unchanged: the account screen lets a salesperson edit a bank opening balance', () =>
  assertSucceeds(updateDoc(ref(SP, 'accounts', 'sys_bank'), { openingBalance: 10, updatedAt: serverTimestamp() })));

await env.cleanup();
console.log(`All ${n} hardening checks passed.`);
