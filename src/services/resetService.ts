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
/** Batches sent to the server at the same time. */
const PARALLEL_BATCHES = 5;

export interface ResetResult {
  entriesDeleted: number;
  productsReset: number;
  openingBalancesCleared: number;
}

type Write = (batch: WriteBatch) => void;

/** Commits groups of writes, never splitting a group unless it is larger than one batch. */
async function commitGroups(groups: Write[][]): Promise<void> {
  const batches: Write[][] = [[]];
  for (const group of groups) {
    if (batches[batches.length - 1].length + group.length > BATCH_LIMIT) batches.push([]);
    for (const write of group) {
      if (batches[batches.length - 1].length >= BATCH_LIMIT) batches.push([]);
      batches[batches.length - 1].push(write);
    }
  }
  const pending = batches.filter((writes) => writes.length > 0);
  for (let i = 0; i < pending.length; i += PARALLEL_BATCHES) {
    await Promise.all(
      pending.slice(i, i + PARALLEL_BATCHES).map((writes) => {
        const batch = writeBatch(db);
        writes.forEach((write) => write(batch));
        return batch.commit();
      })
    );
  }
}

export async function resetBusinessEntries(
  actorUid: string,
  businessId: string,
  options: { clearOpeningBalances: boolean }
): Promise<ResetResult> {
  const read = (name: string) => fetchTenantDocs(businessId, name, actorUid, getDocsFromServer);
  // Read everything together before changing anything.
  const balanceNames = options.clearOpeningBalances ? ['accounts', 'customers', 'suppliers'] : [];
  const [entryLists, products, balanceLists] = await Promise.all([
    Promise.all(ENTRY_COLLECTIONS.map(read)),
    read('products'),
    Promise.all(balanceNames.map(read)),
  ]);

  // The rules protect a closed period, so open the books before deleting anything.
  const businessRef = doc(db, 'businesses', businessId);
  const open = writeBatch(db);
  open.update(businessRef, { closedThroughDate: '', updatedAt: serverTimestamp() });
  await open.commit();

  // One group per voucher, so an interrupted reset never leaves half a voucher in the ledger.
  const byVoucher = new Map<string, Write[]>();
  let entriesDeleted = 0;
  for (const [index, name] of ENTRY_COLLECTIONS.entries()) {
    for (const entry of entryLists[index]) {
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
  for (const product of products) {
    const opening = Number(product.data.openingStock) || 0;
    if ((Number(product.data.currentStock) || 0) === opening) continue;
    productWrites.push((batch) =>
      batch.update(product.ref, { currentStock: opening, updatedAt: serverTimestamp() })
    );
  }
  await commitGroups(productWrites.map((write) => [write]));

  let openingBalancesCleared = 0;
  const balanceWrites: Write[] = [];
  balanceNames.forEach((name, index) => {
    for (const record of balanceLists[index]) {
      if (!Number(record.data.openingBalance)) continue;
      if (name === 'accounts') openingBalancesCleared += 1;
      balanceWrites.push((batch) => batch.update(record.ref, { openingBalance: 0, updatedAt: serverTimestamp() }));
    }
  });
  await commitGroups(balanceWrites.map((write) => [write]));

  // Start document numbers again.
  const logId = generateSafeId('log');
  const finish = writeBatch(db);
  finish.update(businessRef, {
    sequences: DEFAULT_SEQUENCES,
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
