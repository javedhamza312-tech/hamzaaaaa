// Estimates, quotations, orders and challans must save: every field the app writes, inside the 1000-expression budget.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-commercial',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_c', S = 'seller_c', V = 'viewer_c', BIZ = 'biz_c';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', BIZ), { businessId: BIZ, ownerId: O, userId: O, businessName: 'P', createdAt: Timestamp.now() });
  for (const [uid, role] of [[S, 'Salesperson'], [V, 'Viewer']]) {
    await setDoc(doc(db, 'businesses', BIZ, 'members', uid), { uid, userId: uid, businessId: BIZ, role, status: 'active', permissions: { viewInvoices: true, createInvoices: uid === S } });
  }
});
const db = (uid) => env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore();
const line = { productId: 'p1', name: 'Mat', quantity: 2, unit: 'Pcs', rate: 500, lineTotal: 1000 };
const payload = (uid, id, docType, changes = {}) => ({
  id, userId: uid, businessId: BIZ, docType, docNumber: 'D-1', date: '2026-12-05', validUntil: '2026-12-20', poNumber: 'PO',
  partyAccountId: 'ali', partyName: 'Ali Traders', customerPhone: '0300', customerAddress: 'Road', customerNtn: '1',
  items: Array(50).fill(line), subtotal: 1000, itemDiscountTotal: 0, invoiceDiscountAmount: 10, discountAmount: 10,
  discountType: 'fixed', discountPercent: 1, taxAmount: 18, taxEnabled: true, taxScope: 'invoice', taxMode: 'exclusive',
  taxRatePercent: 18, taxableAmount: 990, taxBreakdown: [{ name: 'GST', rate: 18, amount: 18 }], otherCharges: 5,
  otherChargeLabel: 'Freight', otherChargesList: [{ label: 'Freight', amount: 5 }], grandTotal: 1013, status: 'draft',
  vehicleNumber: 'LEA-1', driverName: 'D', warehouseName: 'Main', receiverName: 'R', templateId: 't1',
  termsAndConditions: 'ش'.repeat(1000), narration: 'ن'.repeat(400), convertedVoucherId: '', convertedVoucherNumber: '',
  createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...changes,
});
const collections = { estimates: 'estimate', quotations: 'quotation', proformaInvoices: 'proforma', salesOrders: 'sales_order', deliveryChallans: 'delivery_challan', purchaseOrders: 'purchase_order' };
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };
const ref = (uid, col, id) => doc(db(uid), 'businesses', BIZ, col, id);

for (const [col, type] of Object.entries(collections)) {
  for (const [who, uid] of [['owner', O], ['salesperson', S]]) {
    const id = `${type}_${who}`;
    await t(`${who} creates a full ${type}`, () => assertSucceeds(setDoc(ref(uid, col, id), payload(uid, id, type))));
    await t(`${who} marks the ${type} sent`, () => assertSucceeds(updateDoc(ref(uid, col, id), { status: 'sent', updatedAt: serverTimestamp() })));
  }
  await t(`viewer cannot create a ${type}`, () => assertFails(setDoc(ref(V, col, 'v1'), payload(V, 'v1', type))));
}
const bad = {
  'negative total': { grandTotal: -1 }, 'negative subtotal': { subtotal: -1 }, 'text amount': { taxAmount: '5' },
  'discount over 100%': { discountPercent: 101 }, 'unknown status': { status: 'paid' }, 'unknown discount type': { discountType: 'x' },
  'wrong switch type': { taxEnabled: 'yes' }, 'unknown field': { hacked: true }, 'wrong doc type': { docType: 'quotation' },
  'short date': { date: '1' }, 'number as driver name': { driverName: 5 }, 'number as party name': { partyName: 5 },
  'too long narration': { narration: 'x'.repeat(401) }, 'too long terms': { termsAndConditions: 'x'.repeat(1001) },
  'too long short field': { vehicleNumber: 'x'.repeat(1300) }, 'too many lines': { items: Array(51).fill(line) },
  'items not a list': { items: 'x' }, 'someone else as creator': { userId: V },
};
let b = 0;
for (const [name, changes] of Object.entries(bad)) {
  const id = `bad_${b++}`;
  await t(`rejects ${name}`, () => assertFails(setDoc(ref(O, 'estimates', id), payload(O, id, 'estimate', changes))));
}
// Recurring invoice rules carry the same fields and have to fit the limit too.
const rule = (uid, id, changes = {}) => ({
  id, userId: uid, businessId: BIZ, ruleNumber: 'R-1', title: 'Monthly', partyAccountId: 'ali', partyName: 'Ali',
  customerPhone: '0300', customerAddress: 'Road', customerNtn: '1', items: Array(50).fill(line), subtotal: 1000,
  discountAmount: 10, discountType: 'fixed', discountPercent: 1, taxAmount: 18, taxEnabled: true, taxMode: 'exclusive',
  taxRatePercent: 18, taxBreakdown: [], otherCharges: 5, grandTotal: 1013, frequency: 'custom', customIntervalDays: 10,
  startDate: '2026-12-05', endDate: '2027-12-05', nextRunDate: '2026-12-15', lastRunDate: '', generatedCount: 0,
  status: 'active', autoMode: 'issued', templateId: 't1', termsAndConditions: 'x'.repeat(1000), narration: 'x'.repeat(400),
  createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...changes,
});
for (const [who, uid] of [['owner', O], ['salesperson', S]]) {
  const id = 'rule_' + who;
  await t(`${who} creates a full recurring rule`, () => assertSucceeds(setDoc(ref(uid, 'recurringInvoices', id), rule(uid, id))));
  await t(`${who} pauses it`, () => assertSucceeds(updateDoc(ref(uid, 'recurringInvoices', id), { status: 'paused', updatedAt: serverTimestamp() })));
}
await t('viewer cannot create a recurring rule', () => assertFails(setDoc(ref(V, 'recurringInvoices', 'rv'), rule(V, 'rv'))));
const badRule = {
  'negative total': { grandTotal: -1 }, 'bad frequency': { frequency: 'hourly' }, 'zero interval': { customIntervalDays: 0 },
  'long end date': { endDate: '2027-12-05x' }, 'number as phone': { customerPhone: 5 }, 'empty title': { title: '' },
  'unknown field': { hacked: true }, 'bad mode': { autoMode: 'x' },
};
let r = 0;
for (const [name, changes] of Object.entries(badRule)) {
  const id = `badrule_${r++}`;
  await t(`rejects recurring rule with ${name}`, () => assertFails(setDoc(ref(O, 'recurringInvoices', id), rule(O, id, changes))));
}
await env.cleanup();
console.log(`All ${n} commercial document and recurring rule checks passed.`);
