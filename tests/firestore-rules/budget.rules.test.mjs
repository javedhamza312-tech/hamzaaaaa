// Two everyday writes that went over the 1000-expression limit, with who is and is not allowed to make them.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, writeBatch, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-budget',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
await env.clearFirestore();

const BIZ = 'biz_b';
const O = 'owner_b', CO = 'coowner_b', ADM = 'admin_b', ACC = 'acc_b', JR = 'journal_b', CA = 'cashier_b', SP = 'sales_b',
  INV = 'invoicer_b', VW = 'viewer_b', OFF = 'suspended_b', OUT = 'outsider_b';
const KEYS = ['manageBusiness', 'manageTeam', 'viewAccounts', 'manageAccounts', 'manageCustomers', 'manageSuppliers',
  'viewInventory', 'manageInventory', 'viewInvoices', 'createInvoices', 'approveInvoices', 'deleteInvoices',
  'recordPayments', 'manageExpenses', 'postJournals', 'viewReports', 'viewAuditLogs', 'exportBackup'];
const perms = (...on) => Object.fromEntries(KEYS.map((k) => [k, on.includes(k)]));
const MEMBERS = {
  [CO]: ['Owner', perms(...KEYS)],
  [ADM]: ['Admin', perms(...KEYS)],
  [ACC]: ['Accountant', perms('viewAccounts', 'manageAccounts', 'recordPayments', 'postJournals')],
  [JR]: ['Custom Role', perms('postJournals')],
  [CA]: ['Cashier', perms('viewAccounts', 'manageCustomers', 'viewInventory', 'viewInvoices', 'createInvoices', 'recordPayments', 'manageExpenses')],
  [SP]: ['Salesperson', perms('viewAccounts', 'manageCustomers', 'viewInventory', 'viewInvoices', 'createInvoices')],
  [INV]: ['Custom Role', perms('createInvoices')],
  [VW]: ['Viewer', perms('viewAccounts', 'viewInvoices', 'viewReports')],
  [OFF]: ['Salesperson', perms('createInvoices', 'recordPayments', 'manageAccounts', 'postJournals')],
};

const dbs = new Map();
const db = (uid) => {
  if (!dbs.has(uid)) dbs.set(uid, env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore());
  return dbs.get(uid);
};
const ref = (uid, ...path) => doc(db(uid), 'businesses', BIZ, ...path);

// Every field the app writes on a cheque line and on a payment record.
const line = (id, extra = {}) => ({
  id, userId: O, businessId: BIZ, voucherId: 'v1', voucherNumber: 'RCV-0001', voucherType: 'receipt', date: '2026-11-29',
  accountId: 'sys_bank', accountName: 'Bank', accountCategory: 'Bank Accounts', debit: 100, credit: 0,
  chequeNumber: '000123', chequeDate: '2026-11-29', chequeStatus: 'pending', reconciled: false, reconciledDate: '',
  narration: 'Payment against #INV-0001', createdAt: new Date(), ...extra,
});
const payment = (uid, id, extra = {}) => ({
  id, userId: uid, businessId: BIZ, voucherId: 'v1', linkedVoucherId: 'v1', voucherNumber: 'INV-0001',
  partyAccountId: 'acc_party', partyName: 'Party', date: '2026-11-29', amount: 100, paymentMethod: 'Cheque',
  paymentAccountId: 'sys_bank', paymentAccountName: 'Bank', recordType: 'payment', isReversed: false,
  reference: '000123', notes: 'Payment for #INV-0001', createdAt: serverTimestamp(), ...extra,
});

await env.withSecurityRulesDisabled(async (ctx) => {
  const a = ctx.firestore();
  const seed = (path, data) => setDoc(doc(a, ...path.split('/')), data);
  await seed(`businesses/${BIZ}`, {
    businessId: BIZ, ownerId: O, userId: O, businessName: 'B', currency: 'PKR', language: 'en', initialized: true,
    createdAt: new Date(), updatedAt: new Date(),
  });
  for (const [uid, [role, p]] of Object.entries(MEMBERS)) {
    await seed(`businesses/${BIZ}/members/${uid}`, {
      uid, userId: uid, businessId: BIZ, email: `${uid}@t.dev`, displayName: uid, role, permissions: p,
      status: uid === OFF ? 'suspended' : 'active', createdAt: new Date(), updatedAt: new Date(),
    });
  }
  await seed(`businesses/${BIZ}/vouchers/v1`, {
    id: 'v1', userId: O, businessId: BIZ, voucherType: 'sales', voucherNumber: 'INV-0001', date: '2026-11-29', grandTotal: 100,
    paidAmount: 0, remainingAmount: 100, status: 'unpaid', createdAt: new Date(), updatedAt: new Date(),
  });
  await seed(`businesses/${BIZ}/journalEntries/je1`, line('je1'));
  await seed(`businesses/${BIZ}/journalEntries/je2`, line('je2', { debit: 0, credit: 100 }));
  // A line that does not pass validation stays frozen.
  await seed(`businesses/${BIZ}/journalEntries/je_bad`, line('je_bad', { narration: 'x'.repeat(301) }));
});

let n = 0;
const t = async (name, fn) => {
  try { await fn(); } catch (e) { console.error('FAIL: ' + name); throw e; }
  n++; console.log('PASS: ' + name);
};

// What updateChequeStatus() writes: both lines, the voucher and the audit log.
const cheque = (uid, chequeStatus) => {
  const b = writeBatch(db(uid));
  b.update(ref(uid, 'journalEntries', 'je1'), { chequeStatus });
  b.update(ref(uid, 'journalEntries', 'je2'), { chequeStatus });
  b.update(ref(uid, 'vouchers', 'v1'), { chequeStatus, updatedAt: serverTimestamp() });
  const id = `log_${uid}_${chequeStatus}`;
  b.set(ref(uid, 'auditLogs', id), { id, userId: uid, businessId: BIZ, action: 'CHEQUE', entityType: 'Voucher', entityId: 'v1', summary: 's', createdAt: serverTimestamp() });
  return b.commit();
};
const reconcile = (uid, on) => updateDoc(ref(uid, 'journalEntries', 'je1'), { reconciled: on, reconciledDate: on ? '2026-11-30' : '' });

// ---- Cheque lines ----
for (const uid of [O, CO, ADM, ACC]) {
  await t(`${uid}: clears a cheque`, () => assertSucceeds(cheque(uid, 'cleared')));
}
for (const uid of [O, CO, ADM, ACC, JR]) {
  await t(`${uid}: reconciles a cheque line`, () => assertSucceeds(reconcile(uid, true)));
  await t(`${uid}: marks a cheque line bounced`, () => assertSucceeds(updateDoc(ref(uid, 'journalEntries', 'je1'), { chequeStatus: 'bounced' })));
}
for (const uid of [CA, SP, INV, VW, OFF, OUT]) {
  await t(`${uid}: cannot reconcile or clear a cheque line`, async () => {
    await assertFails(reconcile(uid, false));
    await assertFails(updateDoc(ref(uid, 'journalEntries', 'je1'), { chequeStatus: 'cleared' }));
  });
}
await t('owner cannot change the amount, or set a wrong value', async () => {
  await assertFails(updateDoc(ref(O, 'journalEntries', 'je1'), { debit: 1 }));
  await assertFails(updateDoc(ref(O, 'journalEntries', 'je1'), { chequeStatus: 'lost' }));
  await assertFails(updateDoc(ref(O, 'journalEntries', 'je1'), { reconciled: 'yes' }));
  await assertFails(updateDoc(ref(O, 'journalEntries', 'je1'), { reconciledDate: '2026-11-30 ' }));
  await assertFails(updateDoc(ref(O, 'journalEntries', 'je1'), { reconciledDate: 5 }));
  await assertFails(updateDoc(ref(O, 'journalEntries', 'je1'), { reconciledDate: null }));
  await assertFails(updateDoc(ref(O, 'journalEntries', 'je_bad'), { reconciled: true }));
});

// ---- Payment records ----
for (const uid of [O, CO, ADM, ACC, CA, SP, INV]) {
  await t(`${uid}: writes a payment record`, () => assertSucceeds(setDoc(ref(uid, 'payments', `p_${uid}`), payment(uid, `p_${uid}`))));
}
for (const uid of [JR, VW, OFF, OUT]) {
  await t(`${uid}: cannot write a payment record`, () => assertFails(setDoc(ref(uid, 'payments', `p_${uid}`), payment(uid, `p_${uid}`))));
}
await t('salesperson records a payment (receipt, record, lines, invoice update)', () => {
  const b = writeBatch(db(SP));
  b.set(ref(SP, 'vouchers', 'rec1'), {
    id: 'rec1', userId: SP, businessId: BIZ, voucherType: 'receipt', voucherNumber: 'RCV-0002', date: '2026-11-29', grandTotal: 100,
    paidAmount: 100, remainingAmount: 0, status: 'posted', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  b.set(ref(SP, 'payments', 'p_full'), payment(SP, 'p_full', { voucherId: 'rec1' }));
  for (const [id, extra] of [['rec1_1', {}], ['rec1_2', { debit: 0, credit: 100 }]]) {
    b.set(ref(SP, 'journalEntries', id), line(id, { userId: SP, voucherId: 'rec1', createdAt: serverTimestamp(), ...extra }));
  }
  return assertSucceeds(b.commit());
});
await t('a payment record with a wrong value is refused', async () => {
  const bad = [
    { id: 'other' }, { userId: CA }, { businessId: 'biz_x' }, { voucherId: 'a b' }, { voucherId: 'x'.repeat(129) }, { voucherId: 'missing' },
    { voucherNumber: '' }, { voucherNumber: 'x'.repeat(51) }, { voucherNumber: 5 }, { date: '2026-1-1' }, { amount: 0 }, { amount: '5' },
    { paymentMethod: 'Gold' }, { recordType: 'gift' }, { isReversed: 'no' }, { createdAt: new Date(0) }, { extra: 1 },
  ];
  for (const [field, max] of [['linkedVoucherId', 128], ['partyAccountId', 128], ['partyName', 120], ['paymentAccountId', 128],
    ['paymentAccountName', 120], ['reference', 100], ['notes', 300]]) {
    bad.push({ [field]: 'x'.repeat(max + 1) }, { [field]: 5 }, { [field]: null }, { [field]: ['a'] });
  }
  for (const extra of bad) {
    await assertFails(setDoc(ref(SP, 'payments', 'p_bad'), payment(SP, 'p_bad', extra)));
  }
});

await env.cleanup();
console.log(`All ${n} budget checks passed.`);
