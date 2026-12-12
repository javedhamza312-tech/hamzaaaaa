// Manager role: owner can add one; a Manager can post vouchers and manage accounts but cannot
// manage the team or create system ledger accounts without manageAccounts... (Manager has it).
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-roles',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_r', MG = 'manager_r', NEWBIE = 'new_member_r';
const managerPerms = {
  manageBusiness: false, manageTeam: false, viewAccounts: true, manageAccounts: true, manageCustomers: true,
  manageSuppliers: true, viewInventory: true, manageInventory: true, viewInvoices: true, createInvoices: true,
  approveInvoices: true, deleteInvoices: false, recordPayments: true, manageExpenses: true, postJournals: true,
  viewReports: true, viewAuditLogs: true, exportBackup: false,
};
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), 'businesses', 'biz_r'), { businessId: 'biz_r', ownerId: O, userId: O, businessName: 'R', currency: 'PKR', language: 'en', initialized: true });
});
const c = (u) => env.authenticatedContext(u, { email: `${u}@t.dev`, email_verified: true }).firestore();
const member = (uid, role, perms) => ({
  uid, userId: uid, businessId: 'biz_r', email: `${uid}@t.dev`, displayName: uid, role, customRoleName: '',
  permissions: perms, status: 'active', invitedBy: O, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
});
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('owner can add a member with the Manager role', () =>
  assertSucceeds(setDoc(doc(c(O), 'businesses/biz_r/members', MG), member(MG, 'Manager', managerPerms))));
await t('unknown role names are rejected', () =>
  assertFails(setDoc(doc(c(O), 'businesses/biz_r/members', 'x_r'), member('x_r', 'Superuser', managerPerms))));
await t('Manager cannot add team members (no manageTeam)', () =>
  assertFails(setDoc(doc(c(MG), 'businesses/biz_r/members', NEWBIE), member(NEWBIE, 'Viewer', { viewAccounts: true }))));
await t('Manager can post a voucher', () =>
  assertSucceeds(setDoc(doc(c(MG), 'businesses/biz_r/vouchers/v_mg'), {
    id: 'v_mg', userId: MG, businessId: 'biz_r', voucherType: 'sales', voucherNumber: 'INV-9', date: '2026-11-29',
    grandTotal: 100, paidAmount: 100, remainingAmount: 0, status: 'paid', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  })));
await t('Manager can create a system ledger account (has manageAccounts)', () =>
  assertSucceeds(setDoc(doc(c(MG), 'businesses/biz_r/accounts/sys_cogs'), {
    id: 'sys_cogs', userId: MG, businessId: 'biz_r', name: 'Cost of Goods Sold', category: 'Expense Accounts', groupName: 'Cost of Sales',
    accountCode: '5100', openingBalance: 0, openingType: 'Dr', phone: '', address: '', ntn: '', notes: '', isSystem: true,
    systemCode: 'COST_OF_GOODS_SOLD', isActive: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  })));
await env.cleanup();
console.log(`All ${n} role checks passed.`);
