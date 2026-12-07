// Staff and salary slips: only people who manage expenses (and the owner) can read or change them; nobody else sees salaries.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, serverTimestamp, Timestamp, where } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-payroll',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_p', E = 'expenses_p', V = 'viewer_p', S = 'sales_p', X = 'stranger_p', BIZ = 'biz_p';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', BIZ), { businessId: BIZ, ownerId: O, userId: O, businessName: 'P', createdAt: Timestamp.now() });
  for (const [uid, role, perms] of [[E, 'Custom Role', { manageExpenses: true, deleteInvoices: true }], [V, 'Viewer', { viewInvoices: true }], [S, 'Salesperson', { createInvoices: true }]]) {
    await setDoc(doc(db, 'businesses', BIZ, 'members', uid), { uid, userId: uid, businessId: BIZ, role, status: 'active', permissions: perms });
  }
});
const db = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore();
const eref = (uid, id) => doc(db(uid), 'businesses', BIZ, 'employees', id);
const sref = (uid, id) => doc(db(uid), 'businesses', BIZ, 'salarySlips', id);
const emp = (uid, id, changes = {}) => ({ id, userId: uid, businessId: BIZ, name: 'Bilal', phone: '0300', jobTitle: 'Helper', monthlySalary: 30000, joinDate: '2026-01-01', status: 'active', notes: 'ن'.repeat(400), createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...changes });
const slip = (uid, emp_, month, changes = {}) => ({ id: `${emp_}_${month}`, userId: uid, businessId: BIZ, employeeId: emp_, employeeName: 'Bilal', month, basic: 30000, additions: 2000, absentDays: 1.5, otherDeductions: 500, net: 31000, paidVoucherId: 'v1', paidDate: '2026-12-31', notes: 'x', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...changes });
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };

await t('owner adds a staff member', () => assertSucceeds(setDoc(eref(O, 'e1'), emp(O, 'e1'))));
await t('a member who manages expenses adds one', () => assertSucceeds(setDoc(eref(E, 'e2'), emp(E, 'e2'))));
await t('owner changes the salary and marks the person as left', () => assertSucceeds(updateDoc(eref(O, 'e1'), { monthlySalary: 35000, status: 'left', updatedAt: serverTimestamp() })));
await t('owner writes a full salary slip', () => assertSucceeds(setDoc(sref(O, 'e1_2026-12'), slip(O, 'e1', '2026-12'))));
await t('expenses member writes a slip', () => assertSucceeds(setDoc(sref(E, 'e2_2026-12'), slip(E, 'e2', '2026-12'))));
await t('the slip is updated when paid', () => assertSucceeds(updateDoc(sref(O, 'e1_2026-12'), { paidVoucherId: 'v9', paidDate: '2027-01-01', updatedAt: serverTimestamp() })));
await t('expenses member lists the staff', () => assertSucceeds(getDocs(query(collection(db(E), 'businesses', BIZ, 'employees'), where('businessId', '==', BIZ)))));
await t('expenses member lists the slips', () => assertSucceeds(getDocs(query(collection(db(E), 'businesses', BIZ, 'salarySlips'), where('businessId', '==', BIZ)))));
await t('owner reads a slip', () => assertSucceeds(getDoc(sref(O, 'e1_2026-12'))));
await t('viewer cannot read staff', () => assertFails(getDoc(eref(V, 'e1'))));
await t('viewer cannot read slips', () => assertFails(getDoc(sref(V, 'e1_2026-12'))));
await t('viewer cannot list the slips', () => assertFails(getDocs(query(collection(db(V), 'businesses', BIZ, 'salarySlips'), where('businessId', '==', BIZ)))));
await t('salesperson cannot read or write staff', async () => { await assertFails(getDoc(eref(S, 'e1'))); await assertFails(setDoc(eref(S, 'es'), emp(S, 'es'))); });
await t('salesperson cannot write a slip', () => assertFails(setDoc(sref(S, 'e1_2027-01'), slip(S, 'e1', '2027-01'))));
await t('stranger cannot read', () => assertFails(getDoc(sref(X, 'e1_2026-12'))));
await t('signed-out visitor cannot read', () => assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'businesses', BIZ, 'salarySlips', 'e1_2026-12'))));
await t('an expenses member with delete rights deletes a slip', () => assertSucceeds(deleteDoc(sref(E, 'e2_2026-12'))));
await t('negative salary is rejected', () => assertFails(setDoc(eref(O, 'b1'), emp(O, 'b1', { monthlySalary: -1 }))));
await t('bad status is rejected', () => assertFails(setDoc(eref(O, 'b2'), emp(O, 'b2', { status: 'fired' }))));
await t('unknown field on staff is rejected', () => assertFails(setDoc(eref(O, 'b3'), emp(O, 'b3', { hacked: true }))));
await t('empty name is rejected', () => assertFails(setDoc(eref(O, 'b4'), emp(O, 'b4', { name: '' }))));
await t('staff id that does not match is rejected', () => assertFails(setDoc(eref(O, 'b5'), emp(O, 'b5', { id: 'other' }))));
await t('slip id must be employee + month', () => assertFails(setDoc(sref(O, 'zzz'), slip(O, 'e1', '2026-11', { id: 'zzz' }))));
await t('slip with a negative net is rejected', () => assertFails(setDoc(sref(O, 'e1_2026-10'), slip(O, 'e1', '2026-10', { net: -1 }))));
await t('slip with more than 31 absent days is rejected', () => assertFails(setDoc(sref(O, 'e1_2026-09'), slip(O, 'e1', '2026-09', { absentDays: 32 }))));
await t('slip with a bad month is rejected', () => assertFails(setDoc(sref(O, 'e1_2026-1'), slip(O, 'e1', '2026-1', { id: 'e1_2026-1' }))));
await t('slip with an unknown field is rejected', () => assertFails(setDoc(sref(O, 'e1_2026-08'), slip(O, 'e1', '2026-08', { bonus: 5 }))));
await t('somebody else as the creator is rejected', () => assertFails(setDoc(sref(O, 'e1_2026-07'), slip(S, 'e1', '2026-07'))));
await t('the creator cannot be changed on update', () => assertFails(updateDoc(sref(O, 'e1_2026-12'), { userId: E, updatedAt: serverTimestamp() })));
const pref = (uid, id) => doc(db(uid), 'businesses', BIZ, 'salaryPayments', id);
const pay = (uid, id, changes = {}) => ({ id, userId: uid, businessId: BIZ, employeeId: 'e1', employeeName: 'Bilal', month: '2026-12', date: '2026-12-05', amount: 7500, kind: 'weekly', note: 'week 1', voucherId: 'v1', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...changes });
await t('owner records a weekly payment', () => assertSucceeds(setDoc(pref(O, 'p1'), pay(O, 'p1'))));
await t('expenses member records an advance', () => assertSucceeds(setDoc(pref(E, 'p2'), pay(E, 'p2', { kind: 'advance', amount: 40000.5 }))));
await t('expenses member lists the payments', () => assertSucceeds(getDocs(query(collection(db(E), 'businesses', BIZ, 'salaryPayments'), where('businessId', '==', BIZ)))));
await t('viewer cannot read payments', () => assertFails(getDoc(pref(V, 'p1'))));
await t('viewer cannot list payments', () => assertFails(getDocs(query(collection(db(V), 'businesses', BIZ, 'salaryPayments'), where('businessId', '==', BIZ)))));
await t('salesperson cannot record a payment', () => assertFails(setDoc(pref(S, 'p3'), pay(S, 'p3'))));
await t('stranger cannot read payments', () => assertFails(getDoc(pref(X, 'p1'))));
await t('a payment cannot be edited after it is written', () => assertFails(updateDoc(pref(O, 'p1'), { amount: 1, updatedAt: serverTimestamp() })));
await t('zero or negative amount is rejected', async () => { await assertFails(setDoc(pref(O, 'z1'), pay(O, 'z1', { amount: 0 }))); await assertFails(setDoc(pref(O, 'z2'), pay(O, 'z2', { amount: -5 }))); });
await t('unknown kind is rejected', () => assertFails(setDoc(pref(O, 'z3'), pay(O, 'z3', { kind: 'bonus' }))));
await t('bad month or date is rejected', async () => { await assertFails(setDoc(pref(O, 'z4'), pay(O, 'z4', { month: '2026-1' }))); await assertFails(setDoc(pref(O, 'z5'), pay(O, 'z5', { date: '5-12-2026' }))); });
await t('unknown field on a payment is rejected', () => assertFails(setDoc(pref(O, 'z6'), pay(O, 'z6', { hacked: 1 }))));
await t('id that does not match is rejected', () => assertFails(setDoc(pref(O, 'z7'), pay(O, 'z7', { id: 'other' }))));
await t('somebody else as the creator is rejected', () => assertFails(setDoc(pref(O, 'z8'), pay(S, 'z8'))));
await t('a payment without its voucher id is rejected', () => assertFails(setDoc(pref(O, 'z9'), (({ voucherId, ...rest }) => rest)(pay(O, 'z9')))));
await t('expenses member with delete rights removes a payment line', () => assertSucceeds(deleteDoc(pref(E, 'p2'))));
await t('viewer cannot delete a payment line', () => assertFails(deleteDoc(pref(V, 'p1'))));
await env.cleanup();
console.log(`All ${n} payroll rule checks passed.`);
