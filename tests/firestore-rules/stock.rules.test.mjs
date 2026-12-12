// recordStockMovement(): the exact write set (movement + product update + journal voucher +
// 2 ledger lines + audit log) must be accepted for the owner; an Inventory Manager without
// posting rights records quantity only and must not be able to write ledger documents.
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, writeBatch, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-stock',
  firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) },
});
const O = 'owner_s', IM = 'invmgr_s', B = 'biz_s';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'businesses', B), { businessId: B, ownerId: O, userId: O, businessName: 'S', currency: 'PKR', language: 'en', initialized: true });
  await setDoc(doc(db, `businesses/${B}/members/${IM}`), { uid: IM, userId: IM, businessId: B, role: 'Inventory Manager', status: 'active', permissions: { viewInventory: true, manageInventory: true, manageSuppliers: true } });
  await setDoc(doc(db, `businesses/${B}/products/p1`), { id: 'p1', userId: O, businessId: B, name: 'Widget', unit: 'Pcs', purchaseRate: 50, saleRate: 80, openingStock: 0, currentStock: 10, minStock: 0, location: 'Main Warehouse', createdAt: new Date(), updatedAt: new Date() });
});
const c = (u) => env.authenticatedContext(u, { email: `${u}@t.dev`, email_verified: true }).firestore();

function writes(db, uid, withLedger) {
  const mvId = `stk_${uid}`, vId = `vch_${mvId}`, vNo = 'STK-TEST';
  const b = writeBatch(db);
  b.set(doc(db, `businesses/${B}/stockMovements/${mvId}`), {
    id: mvId, userId: uid, businessId: B, productId: 'p1', productName: 'Widget', movementType: 'damaged', quantity: 2, rate: 50,
    voucherId: withLedger ? vId : '', voucherNumber: withLedger ? vNo : 'DAMAGED', fromLocation: 'Main Warehouse', toLocation: '',
    batchNumber: '', expiryDate: '', serialNumber: '', date: '2026-11-29', notes: '', createdAt: serverTimestamp(),
  });
  b.update(doc(db, `businesses/${B}/products/p1`), { currentStock: 8, location: 'Main Warehouse', updatedAt: serverTimestamp() });
  if (withLedger) {
    const lines = [
      { accountId: 'sys_inventory_adj', accountName: 'Inventory Adjustment', accountCategory: 'Expense Accounts', debit: 100, credit: 0 },
      { accountId: 'sys_inventory_main', accountName: 'Inventory / Stock', accountCategory: 'Assets', debit: 0, credit: 100 },
    ];
    b.set(doc(db, `businesses/${B}/vouchers/${vId}`), {
      id: vId, userId: uid, businessId: B, voucherType: 'journal', voucherNumber: vNo, date: '2026-11-29', journalLines: lines,
      grandTotal: 100, paidAmount: 0, remainingAmount: 0, status: 'posted', workflowStatus: 'issued', isDraft: false,
      narration: 'Stock damaged: Widget', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    lines.forEach((l, i) => b.set(doc(db, `businesses/${B}/journalEntries/jr_${uid}_${i}`), {
      id: `jr_${uid}_${i}`, userId: uid, businessId: B, voucherId: vId, voucherNumber: vNo, voucherType: 'journal', date: '2026-11-29',
      ...l, narration: 'DAMAGED 2 Pcs Widget', createdAt: serverTimestamp(),
    }));
  }
  b.set(doc(db, `businesses/${B}/auditLogs/log_${uid}`), {
    id: `log_${uid}`, userId: uid, businessId: B, action: 'STOCK_DAMAGED', entityType: 'Product', entityId: 'p1',
    summary: 'damaged 2 Pcs for Widget', createdAt: serverTimestamp(),
  });
  return b.commit();
}

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS: ' + name); };
await t('owner: stock movement + ledger journal in one transaction', () => assertSucceeds(writes(c(O), O, true)));
await t('inventory manager: quantity-only movement accepted', () => assertSucceeds(writes(c(IM), IM, false)));
await t('inventory manager: cannot post ledger documents', () => assertFails(writes(c(IM), `${IM}2`.slice(0, 20), true)));
await env.cleanup();
console.log(`All ${n} stock movement checks passed.`);
