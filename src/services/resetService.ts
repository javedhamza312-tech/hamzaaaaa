/**
 * Reset entries: removes every posted transaction of one business and keeps the master records
 * (accounts, customers, suppliers, products, settings, quotations/orders, audit log).
 * The caller must save a full backup first.
 */
import { doc, getDocsFromServer, serverTimestamp, writeBatch, DocumentReference, WriteBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { generateSafeId, sanitizeStr } from '../types/accounting';
import { DEFAULT_SEQUENCES } from './firestoreService';
import { fetchTenantDocs } from './migrationService';

const ENTRY_COLLECTIONS = [
  'vouchers',
  'journalEntries',
  'invoiceItems',
  'invoiceTaxes',
  'payments',
  'stockMovements',
  'expenses',
];
const BATCH_LIMIT = 400;

export interface ResetResult {
  entriesDeleted: number;
  productsReset: number;
  openingBalancesCleared: number;
}

type Write = (batch: WriteBatch) => void;

/** Commits groups of writes, never splitting a group unless it is larger than one batch. */
async function commitGroups(groups: Write[][]): Promise<void> {
  let batch = writeBatch(db);
  let size = 0;
  for (const group of groups) {
    if (size > 0 && size + group.length > BATCH_LIMIT) {
      await batch.commit();
      batch = writeBatch(db);
      size = 0;
    }
    for (const write of group) {
      write(batch);
      size += 1;
      if (size >= BATCH_LIMIT) {
        await batch.commit();
        batch = writeBatch(db);
        size = 0;
      }
    }
  }
  if (size > 0) await batch.commit();
}

export async function resetBusinessEntries(
  actorUid: string,
  businessId: string,
  options: { clearOpeningBalances: boolean }
): Promise<ResetResult> {
  const read = (name: string) => fetchTenantDocs(businessId, name, actorUid, getDocsFromServer);

  // One group per voucher, so an interrupted reset never leaves half a voucher in the ledger.
  const byVoucher = new Map<string, Write[]>();
  let entriesDeleted = 0;
  for (const name of ENTRY_COLLECTIONS) {
    for (const entry of await read(name)) {
      // Opening stock belongs to the product, not to a transaction.
      if (name === 'stockMovements' && entry.data.voucherNumber === 'OPENING') continue;
      const ref: DocumentReference = entry.ref;
      const key = String(name === 'vouchers' ? ref.id : entry.data.voucherId || ref.id);
      const group = byVoucher.get(key) || [];
      group.push((batch) => batch.delete(ref));
      byVoucher.set(key, group);
      entriesDeleted += 1;
    }
  }
  await commitGroups([...byVoucher.values()]);

  const productWrites: Write[] = [];
  for (const product of await read('products')) {
    const opening = Number(product.data.openingStock) || 0;
    if ((Number(product.data.currentStock) || 0) === opening) continue;
    productWrites.push((batch) =>
      batch.update(product.ref, { currentStock: opening, updatedAt: serverTimestamp() })
    );
  }
  await commitGroups(productWrites.map((write) => [write]));

  let openingBalancesCleared = 0;
  if (options.clearOpeningBalances) {
    const writes: Write[] = [];
    for (const name of ['accounts', 'customers', 'suppliers']) {
      for (const record of await read(name)) {
        if (!Number(record.data.openingBalance)) continue;
        if (name === 'accounts') openingBalancesCleared += 1;
        writes.push((batch) => batch.update(record.ref, { openingBalance: 0, updatedAt: serverTimestamp() }));
      }
    }
    await commitGroups(writes.map((write) => [write]));
  }

  // Start document numbers again and reopen any closed period (its closing entry is gone).
  const logId = generateSafeId('log');
  const finish = writeBatch(db);
  finish.update(doc(db, 'businesses', businessId), {
    sequences: DEFAULT_SEQUENCES,
    closedThroughDate: '',
    updatedAt: serverTimestamp(),
  });
  finish.set(doc(db, 'businesses', businessId, 'auditLogs', logId), {
    id: logId,
    userId: actorUid,
    businessId,
    action: 'RESET_ENTRIES',
    entityType: 'Business',
    entityId: businessId,
    summary: sanitizeStr(
      `Reset all entries: ${entriesDeleted} records deleted${options.clearOpeningBalances ? ', opening balances cleared' : ''}`,
      300
    ),
    createdAt: serverTimestamp(),
  });
  await finish.commit();

  return { entriesDeleted, productsReset: productWrites.length, openingBalancesCleared };
}
