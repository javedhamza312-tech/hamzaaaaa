// Replicates the writes postVoucher() performs for a stock purchase / sale, using the same
// payload shapes as src/services/firestoreService.ts, and checks them against the rules.
// Usage: node posting.test.mjs <rulesFile>
import fs from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, writeBatch, serverTimestamp } from 'firebase/firestore';

const rulesFile = process.argv[2] || new URL('../../firestore.rules', import.meta.url);
const env = await initializeTestEnvironment({
  projectId: 'demo-posting-' + Math.random().toString(36).slice(2, 8),
  firestore: { rules: fs.readFileSync(rulesFile, 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const A = 'owner_a', M = 'cashier_a', PH = 'phone_cashier_a';
const BIZ = 'biz_a';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', BIZ), {
    businessId: BIZ, ownerId: A, userId: A, businessName: 'Test Biz', currency: 'PKR', language: 'en', initialized: true,
    prefixes: { sales: 'INV-', purchase: 'PUR-' }, sequences: { sales: 1, purchase: 1 }, migrationVersion: 2,
    createdAt: new Date(), updatedAt: new Date(),
  });
  await setDoc(doc(db, 'businesses', BIZ, 'members', M), {
    uid: M, userId: M, businessId: BIZ, role: 'Cashier', status: 'active',
    permissions: { createInvoices: true, recordPayments: true, viewInventory: true },
  });
  await setDoc(doc(db, 'businesses', BIZ, 'members', PH), {
    uid: PH, userId: PH, businessId: BIZ, role: 'Cashier', status: 'active',
    permissions: { createInvoices: true, recordPayments: true, viewInventory: true },
  });
  await setDoc(doc(db, 'businesses', BIZ, 'products', 'p1'), {
    id: 'p1', userId: A, businessId: BIZ, name: 'Widget', unit: 'Pcs', purchaseRate: 50, saleRate: 80,
    openingStock: 0, currentStock: 5, minStock: 0, createdAt: new Date(), updatedAt: new Date(),
  });
});

function payloads(uid, vId, type) {
  const voucher = {
    id: vId, userId: uid, businessId: BIZ, voucherType: type, voucherNumber: vId, date: '2026-11-29', dueDate: '2026-11-29', poNumber: '',
    partyAccountId: 'acc_party', partyName: 'Party', primaryAccountId: 'sys_inventory_main', primaryAccountName: 'Inventory / Stock',
    paymentAccountId: 'sys_cash_main', linkedVoucherId: '', linkedInvoiceNumber: '', convertedFromId: '', convertedFromType: '',
    items: [{ productId: 'p1', name: 'Widget', unit: 'Pcs', quantity: 10, rate: 50, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: 'No Tax', taxRate: 0, taxAmount: 0, lineTotal: 500 }],
    journalLines: [{ accountId: 'sys_inventory_main', accountName: 'Inventory', accountCategory: 'Assets', debit: 500, credit: 0 }],
    subtotal: 500, itemDiscountTotal: 0, invoiceDiscountAmount: 0, discountAmount: 0, discountType: 'percent', discountPercent: 0,
    taxAmount: 0, taxEnabled: false, taxScope: 'invoice', taxMode: 'exclusive', taxRatePercent: 0, taxableAmount: 500, taxBreakdown: [],
    otherCharges: 0, otherChargeLabel: '', otherChargesList: [], attachmentName: '', paymentMethod: 'Cash', paymentAccountName: 'Cash-in-Hand',
    paymentReference: '', chequeNumber: '', chequeDate: '', customerPhone: '', customerAddress: '', customerNtn: '', signatureName: '',
    grandTotal: 500, paidAmount: 200, remainingAmount: 300, status: 'partial', workflowStatus: 'partial', isDraft: false, returnStock: true,
    cancelledReason: '', templateId: '', termsAndConditions: '', idempotencyKey: '', warehouseName: 'Main Warehouse', narration: '',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  };
  const item = {
    id: `itm_${vId}`, userId: uid, businessId: BIZ, voucherId: vId, voucherNumber: vId, productId: 'p1', name: 'Widget', itemType: 'product',
    unit: 'Pcs', quantity: 10, rate: 50, discountType: 'percent', discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: 'No Tax',
    taxRate: 0, taxMode: 'exclusive', taxableAmount: 0, taxAmount: 0, lineTotal: 500, createdAt: serverTimestamp(),
  };
  const payment = {
    id: `pmt_${vId}`, userId: uid, businessId: BIZ, voucherId: vId, linkedVoucherId: vId, voucherNumber: vId, partyAccountId: 'acc_party',
    partyName: 'Party', date: '2026-11-29', amount: 200, paymentMethod: 'Cash', paymentAccountId: 'sys_cash_main',
    paymentAccountName: 'Cash-in-Hand', recordType: 'payment', isReversed: false, reference: '', notes: `${type.toUpperCase()} #${vId}`,
    createdAt: serverTimestamp(),
  };
  const je = (n, accountId, cat, dr, cr) => ({
    id: `jr_${vId}_${n}`, userId: uid, businessId: BIZ, voucherId: vId, voucherNumber: vId, voucherType: type, date: '2026-11-29',
    accountId, accountName: accountId, accountCategory: cat, debit: dr, credit: cr, narration: 'Purchases', createdAt: serverTimestamp(),
  });
  const mv = {
    id: `stk_${vId}`, userId: uid, businessId: BIZ, productId: 'p1', productName: 'Widget', movementType: type, quantity: 10, rate: 50,
    voucherId: vId, voucherNumber: vId, fromLocation: '', toLocation: 'Main Warehouse', date: '2026-11-29', notes: `${type.toUpperCase()} ${vId}`,
    createdAt: serverTimestamp(),
  };
  const log = {
    id: `log_${vId}`, userId: uid, businessId: BIZ, action: `POST_${type.toUpperCase()}`, entityType: 'Voucher', entityId: vId,
    summary: `Posted ${type} #${vId} (Party) = 500`, createdAt: serverTimestamp(),
  };
  return { voucher, item, payment, je, mv, log };
}

const results = [];
async function attempt(label, fn) {
  try { await fn(); results.push(`OK     ${label}`); }
  catch (e) { results.push(`DENIED ${label} ${/1000 expressions/.test(e.message) ? '[EXPRESSION LIMIT]' : '[' + String(e.message).replace(/\s+/g, ' ').slice(0, 140) + ']'}`); }
}

for (const [uid, who] of [[A, 'owner'], [M, 'cashier'], [PH, 'phone cashier']]) {
  // Phone sign-in tokens carry no email; they take the longer branch of isVerified().
  const claims = uid === PH
    ? { phone_number: '+923001234567', firebase: { sign_in_provider: 'phone' } }
    : { email: `${uid}@t.dev`, email_verified: true };
  const db = env.authenticatedContext(uid, claims).firestore();
  // Each document on its own (voucher pre-created with rules disabled where a sibling needs it)
  const solo = `vsolo_${uid}`;
  const p = payloads(uid, solo, 'purchase');
  await attempt(`${who}: voucher (full payload) alone`, () => setDoc(doc(db, 'businesses', BIZ, 'vouchers', solo), p.voucher));
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'businesses', BIZ, 'vouchers', solo), { ...p.voucher, createdAt: new Date(), updatedAt: new Date() }); });
  await attempt(`${who}: invoiceItem alone`, () => setDoc(doc(db, 'businesses', BIZ, 'invoiceItems', p.item.id), p.item));
  await attempt(`${who}: payment alone`, () => setDoc(doc(db, 'businesses', BIZ, 'payments', p.payment.id), p.payment));
  // A journal line is only accepted in the same write as its voucher.
  await attempt(`${who}: journalEntry with its voucher`, () => {
    const b = writeBatch(db);
    b.update(doc(db, 'businesses', BIZ, 'vouchers', solo), { updatedAt: serverTimestamp() });
    b.set(doc(db, 'businesses', BIZ, 'journalEntries', `jr_${solo}_1`), p.je(1, 'sys_inventory_main', 'Assets', 500, 0));
    return b.commit();
  });
  await attempt(`${who}: stockMovement alone`, () => setDoc(doc(db, 'businesses', BIZ, 'stockMovements', p.mv.id), p.mv));
  await attempt(`${who}: product stock update alone`, () => updateDoc(doc(db, 'businesses', BIZ, 'products', 'p1'), { currentStock: 15, updatedAt: serverTimestamp() }));
  await attempt(`${who}: business sequence update alone`, () => updateDoc(doc(db, 'businesses', BIZ), { sequences: { sales: 1, purchase: 2 }, updatedAt: serverTimestamp() }));
  await attempt(`${who}: auditLog alone`, () => setDoc(doc(db, 'businesses', BIZ, 'auditLogs', p.log.id), p.log));

  // Whole posting as one atomic batch (what runTransaction commits)
  const vId = `vfull_${uid}`;
  const q = payloads(uid, vId, 'purchase');
  await attempt(`${who}: FULL purchase posting batch (9 writes)`, async () => {
    const b = writeBatch(db);
    b.set(doc(db, 'businesses', BIZ, 'vouchers', vId), q.voucher);
    b.set(doc(db, 'businesses', BIZ, 'invoiceItems', q.item.id), q.item);
    b.set(doc(db, 'businesses', BIZ, 'payments', q.payment.id), q.payment);
    b.set(doc(db, 'businesses', BIZ, 'journalEntries', `jr_${vId}_1`), q.je(1, 'sys_inventory_main', 'Assets', 500, 0));
    b.set(doc(db, 'businesses', BIZ, 'journalEntries', `jr_${vId}_2`), q.je(2, 'acc_party', 'Suppliers', 0, 500));
    b.set(doc(db, 'businesses', BIZ, 'journalEntries', `jr_${vId}_3`), q.je(3, 'acc_party', 'Suppliers', 200, 0));
    b.set(doc(db, 'businesses', BIZ, 'journalEntries', `jr_${vId}_4`), q.je(4, 'sys_cash_main', 'Cash-in-hand', 0, 200));
    b.set(doc(db, 'businesses', BIZ, 'stockMovements', q.mv.id), q.mv);
    b.update(doc(db, 'businesses', BIZ, 'products', 'p1'), { currentStock: 25, updatedAt: serverTimestamp() });
    b.update(doc(db, 'businesses', BIZ), { sequences: { sales: 1, purchase: 3 }, updatedAt: serverTimestamp() });
    b.set(doc(db, 'businesses', BIZ, 'auditLogs', q.log.id), q.log);
    await b.commit();
  });
}
await env.cleanup();
console.log(results.join('\n'));
if (results.some((r) => r.startsWith('DENIED'))) {
  console.error('FAIL: a valid posting write was DENIED by the rules');
  process.exit(1);
}
console.log('All posting writes accepted (owner, team member, phone-sign-in member).');
