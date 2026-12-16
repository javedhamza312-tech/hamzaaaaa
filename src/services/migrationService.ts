import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  DocumentReference,
  getDocFromServer,
  getDocsFromServer,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../lib/firebase';
import { ROLE_PERMISSION_PRESETS } from '../lib/rbac';
import { applyCloudBranding, getBusinessLogo, getBusinessSignature, getBusinessStamp, getSignatoryName } from '../lib/brandingStorage';
import { EXTRA_COLLECTIONS, NotRestored, SkipReason, brandingFromBackup, planExtraRecords, settingsFromBackup } from '../lib/restoreExtras';
import {
  BackupSnapshotMeta,
  MigrationReport,
  generateSafeId,
  sanitizeStr,
} from '../types/accounting';

const SUBCOLLECTIONS_TO_BACKUP = [
  'accounts',
  'customers',
  'suppliers',
  'warehouses',
  'expenses',
  'taxProfiles',
  'taxRates',
  'categories',
  'products',
  'vouchers',
  'proformaInvoices',
  'quotations',
  'estimates',
  'deliveryChallans',
  'salesOrders',
  'purchaseOrders',
  'recurringInvoices',
  'invoiceTemplates',
  'invoiceItems',
  'invoiceTaxes',
  'payments',
  'journalEntries',
  'stockMovements',
  'auditLogs',
  'members',
  'installmentPlans',
  'employees',
  'salaryPayments',
  'salarySlips',
  'pieceRecords',
  // Older record layouts the security rules still allow; normally empty.
  'invoices',
  'transactions',
] as const;

/**
 * Some roles may not see these; the file then lists them under "notIncluded". portalLinks is left out on
 * purpose: it only holds the secret addresses of customer statement pages.
 */
const MAY_BE_HIDDEN: ReadonlySet<string> = new Set([
  'auditLogs', 'members', 'installmentPlans', 'employees', 'salaryPayments', 'salarySlips', 'pieceRecords', 'invoices', 'transactions',
]);
/** Settings documents. They can only be read one by one, not listed. */
const PREFERENCE_DOCS = ['messaging', 'budgets', 'branding'];

const SUBCOLLECTIONS_TO_BACKFILL = [
  'accounts',
  'customers',
  'suppliers',
  'warehouses',
  'expenses',
  'taxProfiles',
  'taxRates',
  'categories',
  'products',
  'vouchers',
  'proformaInvoices',
  'quotations',
  'estimates',
  'deliveryChallans',
  'salesOrders',
  'purchaseOrders',
  'recurringInvoices',
  'invoiceTemplates',
  'invoiceItems',
  'invoiceTaxes',
  'payments',
  'journalEntries',
  'stockMovements',
  'auditLogs',
] as const;

export async function fetchTenantDocs(businessId: string, subCol: string, ownerUid: string, read = getDocs) {
  const colRef = collection(db, 'businesses', businessId, subCol);
  // Query with businessId first if already backfilled, or fallback to legacy userId == ownerUid
  const snapByBiz = await read(query(colRef, where('businessId', '==', businessId)));
  // Security rules only allow member lists filtered by businessId; the legacy userId query would be refused.
  if (subCol === 'members') {
    return snapByBiz.docs.map((d) => ({ ref: d.ref, data: d.data() as Record<string, unknown> }));
  }
  if (businessId !== ownerUid || !snapByBiz.empty) {
    // Also fetch legacy docs owned by ownerUid if same businessId === ownerUid so nothing is missed
    if (businessId === ownerUid) {
      const snapByUser = await read(query(colRef, where('userId', '==', ownerUid)));
      const merged = new Map<string, { ref: DocumentReference; data: Record<string, unknown> }>();
      snapByBiz.forEach((d) => merged.set(d.id, { ref: d.ref, data: d.data() as Record<string, unknown> }));
      snapByUser.forEach((d) => {
        if (!merged.has(d.id)) {
          merged.set(d.id, { ref: d.ref, data: d.data() as Record<string, unknown> });
        }
      });
      return Array.from(merged.values());
    }
    return snapByBiz.docs.map((d) => ({ ref: d.ref, data: d.data() as Record<string, unknown> }));
  }

  const snapByUser = await read(query(colRef, where('userId', '==', ownerUid)));
  return snapByUser.docs.map((d) => ({ ref: d.ref, data: d.data() as Record<string, unknown> }));
}

/**
 * Dry-run migration status check: inspects existing records without modifying anything.
 */
export async function analyzeMigrationStatus(
  user: User,
  businessId: string
): Promise<MigrationReport> {
  const bizSnap = await getDoc(doc(db, 'businesses', businessId));
  const bizData = (bizSnap.data() || {}) as Record<string, unknown>;
  const memberSnap = await getDoc(doc(db, 'businesses', businessId, 'members', user.uid));
  const userSnap = await getDoc(doc(db, 'users', user.uid));
  const membershipSnap = await getDoc(doc(db, 'users', user.uid, 'businessMemberships', businessId));

  const legacyBusinessMissingFields: string[] = [];
  if (!bizData.businessId) legacyBusinessMissingFields.push('businessId');
  if (!bizData.ownerId) legacyBusinessMissingFields.push('ownerId');
  if (Number(bizData.migrationVersion || 0) < 2) legacyBusinessMissingFields.push('migrationVersion');
  if (!memberSnap.exists()) legacyBusinessMissingFields.push('members/' + user.uid);
  if (!userSnap.exists()) legacyBusinessMissingFields.push('users/' + user.uid);
  if (!membershipSnap.exists()) legacyBusinessMissingFields.push('businessMemberships');

  const recordsToBackfill: Record<string, number> = {};
  let totalExistingRecords = 0;

  for (const subCol of SUBCOLLECTIONS_TO_BACKFILL) {
    try {
      const docs = await fetchTenantDocs(businessId, subCol, user.uid);
      totalExistingRecords += docs.length;
      const missingBizId = docs.filter((d) => d.data.businessId !== businessId).length;
      if (missingBizId > 0) {
        recordsToBackfill[subCol] = missingBizId;
      }
    } catch {
      // Ignore optional collections if empty/unavailable
    }
  }

  let lastBackupAt: string | undefined;
  try {
    const backupsSnap = await getDocs(
      query(collection(db, 'businesses', businessId, 'backups'), where('businessId', '==', businessId))
    );
    if (!backupsSnap.empty) {
      const sorted = backupsSnap.docs
        .map((d) => d.data() as BackupSnapshotMeta & { createdAt?: { toDate?: () => Date } })
        .sort((a, b) => (b.id > a.id ? 1 : -1));
      const dt = sorted[0]?.createdAt?.toDate?.();
      lastBackupAt = dt ? dt.toISOString() : undefined;
    }
  } catch {
    // Ignore backup query error on un-migrated workspaces
  }

  const totalPendingBackfills = Object.values(recordsToBackfill).reduce((s, v) => s + v, 0);
  const needsMigration = legacyBusinessMissingFields.length > 0 || totalPendingBackfills > 0;

  return {
    businessId,
    needsMigration,
    alreadyMigrated: !needsMigration && Number(bizData.migrationVersion || 0) >= 2,
    legacyBusinessMissingFields,
    recordsToBackfill,
    totalExistingRecords,
    lastBackupAt,
  };
}

/**
 * Exports all existing business collections into a downloadable JSON snapshot and records an immutable backup manifest.
 */
export async function exportFullBusinessBackupJson(
  user: User,
  businessId: string,
  notes?: string
): Promise<{ backupMeta: BackupSnapshotMeta; jsonString: string; fileName: string }> {
  const bizSnap = await getDocFromServer(doc(db, 'businesses', businessId)).catch(() => {
    throw new Error('Backup stopped: could not reach the server. Check your internet and try again.');
  });
  if (!bizSnap.exists()) {
    throw new Error('Business profile not found for backup.');
  }

  const snapshot: Record<string, unknown> = {
    exportedAt: new Date().toISOString(),
    exportedBy: user.uid,
    businessId,
    schemaVersion: 2,
    business: bizSnap.data(),
    collections: {} as Record<string, unknown[]>,
  };

  const counts: Record<string, number> = {};
  const collectionsObj = snapshot.collections as Record<string, unknown[]>;
  const notIncluded: string[] = [];

  // All collections are requested together; one slow request after another made this take very long.
  const results = await Promise.all(
    SUBCOLLECTIONS_TO_BACKUP.map(async (subCol) => {
      try {
        const docs = await fetchTenantDocs(businessId, subCol, user.uid, getDocsFromServer);
        return docs.map((d) => d.data);
      } catch (error) {
        // Some records may be hidden from some roles; anything else must not be skipped.
        const hidden = (error as { code?: string }).code === 'permission-denied' && MAY_BE_HIDDEN.has(subCol);
        if (!hidden) throw new Error(`Backup stopped: could not read "${subCol}". Check your internet and try again.`);
        notIncluded.push(subCol);
        return [];
      }
    })
  );
  SUBCOLLECTIONS_TO_BACKUP.forEach((subCol, index) => {
    collectionsObj[subCol] = results[index];
    counts[subCol] = results[index].length;
  });

  const preferences = await Promise.all(
    PREFERENCE_DOCS.map(async (id) => {
      try {
        const snap = await getDocFromServer(doc(db, 'businesses', businessId, 'preferences', id));
        return snap.exists() ? { ...snap.data(), id } : null;
      } catch (error) {
        if ((error as { code?: string }).code !== 'permission-denied') {
          throw new Error('Backup stopped: could not read "preferences". Check your internet and try again.');
        }
        notIncluded.push(`preferences/${id}`);
        return null;
      }
    })
  );
  collectionsObj.preferences = preferences.filter(Boolean);
  counts.preferences = collectionsObj.preferences.length;
  if (notIncluded.length) snapshot.notIncluded = notIncluded;
  // Logo, stamp and signature as this device has them (the app reads them from the device).
  snapshot.deviceBranding = {
    logo: getBusinessLogo(businessId),
    stamp: getBusinessStamp(businessId),
    signature: getBusinessSignature(businessId),
    signatoryName: getSignatoryName(businessId),
  };

  const backupId = generateSafeId('bkp');
  const backupPayload = {
    id: backupId,
    userId: user.uid,
    businessId,
    migrationVersion: 2,
    counts,
    notes: sanitizeStr(notes || 'Pre-migration full JSON backup snapshot', 300),
    createdAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'businesses', businessId, 'backups', backupId), backupPayload);
    const logId = generateSafeId('log');
    batch.set(doc(db, 'businesses', businessId, 'auditLogs', logId), {
      id: logId,
      userId: user.uid,
      businessId,
      action: 'CREATE_BUSINESS_BACKUP',
      entityType: 'Backup',
      entityId: backupId,
      summary: sanitizeStr(
        `Exported backup snapshot (${Object.values(counts).reduce((a, b) => a + b, 0)} records)`,
        300
      ),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch {
    // Allow local JSON export even if backup manifest write fails
  }

  const jsonString = JSON.stringify(snapshot, null, 2);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const fileName = `book-genius-backup-${businessId.slice(0, 12)}-${stamp}.json`;

  return {
    backupMeta: backupPayload as unknown as BackupSnapshotMeta,
    jsonString,
    fileName,
  };
}

/**
 * Non-destructive idempotent migration:
 * - Never deletes existing records or resets balances.
 * - Preserves legacy /businesses/{uid} documents.
 * - Creates users/{uid}, members/{uid} (Owner), businessMemberships/{businessId}.
 * - Stamping missing businessId onto existing subcollection documents.
 */
export async function runNonDestructiveMigration(
  user: User,
  businessId: string
): Promise<{ updatedRecords: number; usedCloudFunction: boolean }> {
  // Attempt Cloud Function first if deployed
  try {
    const fn = httpsCallable<{ businessId: string }, { updatedRecords: number }>(
      functions,
      'migrateLegacyBusiness'
    );
    const res = await fn({ businessId });
    if (res.data && typeof res.data.updatedRecords === 'number') {
      return { updatedRecords: res.data.updatedRecords, usedCloudFunction: true };
    }
  } catch {
    // Fallback cleanly to verified client-side non-destructive idempotent batch migration
  }

  const bizRef = doc(db, 'businesses', businessId);
  const bizSnap = await getDoc(bizRef);
  if (!bizSnap.exists()) {
    throw new Error('Business document does not exist.');
  }
  const bizData = bizSnap.data() as Record<string, unknown>;
  const existingOwner = (bizData.ownerId as string) || (bizData.userId as string) || user.uid;
  if (existingOwner !== user.uid && businessId !== user.uid) {
    throw new Error('Only the business owner can run schema migration.');
  }

  let updatedRecords = 0;

  // Step 1: Ensure user profile, business ownership fields, member doc, and membership index
  const setupBatch = writeBatch(db);
  const userRef = doc(db, 'users', user.uid);
  const userSnap = await getDoc(userRef);
  if (!userSnap.exists()) {
    setupBatch.set(userRef, {
      uid: user.uid,
      displayName: sanitizeStr(user.displayName || user.email?.split('@')[0] || 'User', 120),
      email: sanitizeStr((user.email || '').toLowerCase(), 150) || 'user@hisabpro.local',
      phone: sanitizeStr(user.phoneNumber || '', 30),
      profileImage: sanitizeStr(user.photoURL || '', 1200),
      accountStatus: 'active',
      activeBusinessId: businessId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    updatedRecords++;
  }

  if (!bizData.businessId || !bizData.ownerId || Number(bizData.migrationVersion || 0) < 2) {
    setupBatch.update(bizRef, {
      businessId,
      ownerId: user.uid,
      migrationVersion: 2,
      updatedAt: serverTimestamp(),
    });
    updatedRecords++;
  }

  const memberRef = doc(db, 'businesses', businessId, 'members', user.uid);
  const memberSnap = await getDoc(memberRef);
  if (!memberSnap.exists()) {
    setupBatch.set(memberRef, {
      uid: user.uid,
      businessId,
      userId: user.uid,
      email: sanitizeStr((user.email || '').toLowerCase(), 150) || 'owner@hisabpro.local',
      displayName: sanitizeStr(user.displayName || (bizData.ownerName as string) || 'Owner', 120),
      role: 'Owner',
      customRoleName: '',
      permissions: ROLE_PERMISSION_PRESETS.Owner,
      status: 'active',
      invitedBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    updatedRecords++;
  }

  const membershipRef = doc(db, 'users', user.uid, 'businessMemberships', businessId);
  const membershipSnap = await getDoc(membershipRef);
  if (!membershipSnap.exists()) {
    setupBatch.set(membershipRef, {
      businessId,
      userId: user.uid,
      businessName: sanitizeStr((bizData.businessName as string) || 'My Business', 120),
      ownerId: user.uid,
      role: 'Owner',
      customRoleName: '',
      status: 'active',
      currency: sanitizeStr((bizData.currency as string) || 'PKR', 10) || 'PKR',
      country: sanitizeStr((bizData.country as string) || 'Pakistan', 80),
      businessLogo: sanitizeStr((bizData.businessLogo as string) || '', 1200),
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    updatedRecords++;
  }

  await setupBatch.commit();

  // Step 2: Backfill businessId non-destructively onto legacy subcollection records in safe chunks
  let activeBatch = writeBatch(db);
  let opsInBatch = 0;

  const commitChunkIfNeeded = async (force = false) => {
    if (opsInBatch >= 350 || (force && opsInBatch > 0)) {
      await activeBatch.commit();
      activeBatch = writeBatch(db);
      opsInBatch = 0;
    }
  };

  for (const subCol of SUBCOLLECTIONS_TO_BACKFILL) {
    const docs = await fetchTenantDocs(businessId, subCol, user.uid);
    for (const item of docs) {
      if (item.data.businessId === businessId) continue;

      const mutableWithUpdatedAt = [
        'accounts',
        'suppliers',
        'warehouses',
        'expenses',
        'taxProfiles',
        'taxRates',
        'categories',
        'products',
        'vouchers',
        'proformaInvoices',
        'quotations',
        'estimates',
        'deliveryChallans',
        'salesOrders',
        'purchaseOrders',
        'recurringInvoices',
        'invoiceTemplates',
      ].includes(subCol);

      if (mutableWithUpdatedAt) {
        activeBatch.update(item.ref, {
          businessId,
          updatedAt: serverTimestamp(),
        });
      } else {
        activeBatch.update(item.ref, { businessId });
      }
      opsInBatch++;
      updatedRecords++;
      await commitChunkIfNeeded(false);
    }
  }

  const logId = generateSafeId('log');
  activeBatch.set(doc(db, 'businesses', businessId, 'auditLogs', logId), {
    id: logId,
    userId: user.uid,
    businessId,
    action: 'MIGRATE_LEGACY_BUSINESS',
    entityType: 'Business',
    entityId: businessId,
    summary: sanitizeStr(
      `Non-destructive migration v2 completed (${updatedRecords} records tagged with businessId)`,
      300
    ),
    createdAt: serverTimestamp(),
  });
  opsInBatch++;
  await commitChunkIfNeeded(true);

  return { updatedRecords, usedCloudFunction: false };
}

export interface RestoreSummary {
  restoredCount: number;
  skippedCount: number;
  countsByCollection: Record<string, number>;
  /** Records in the file that were left out, and why. */
  notRestored: NotRestored[];
}

const RESTORE_STAGES: ReadonlyArray<ReadonlyArray<{ name: string; idField: string; hasUpdatedAt: boolean; hasCreatedBy: boolean }>> = [
  [
    { name: 'accounts', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'categories', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'taxRates', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'taxProfiles', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'warehouses', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
  ],
  [
    { name: 'products', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'customers', idField: 'customerId', hasUpdatedAt: true, hasCreatedBy: true },
    { name: 'suppliers', idField: 'supplierId', hasUpdatedAt: true, hasCreatedBy: true },
  ],
  [
    { name: 'vouchers', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'proformaInvoices', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'quotations', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'estimates', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'deliveryChallans', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'salesOrders', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'purchaseOrders', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'recurringInvoices', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'invoiceTemplates', idField: 'id', hasUpdatedAt: true, hasCreatedBy: false },
    { name: 'expenses', idField: 'id', hasUpdatedAt: true, hasCreatedBy: true },
  ],
  [
    { name: 'invoiceItems', idField: 'id', hasUpdatedAt: false, hasCreatedBy: false },
    { name: 'invoiceTaxes', idField: 'id', hasUpdatedAt: false, hasCreatedBy: false },
    { name: 'payments', idField: 'id', hasUpdatedAt: false, hasCreatedBy: false },
    { name: 'journalEntries', idField: 'id', hasUpdatedAt: false, hasCreatedBy: false },
    { name: 'stockMovements', idField: 'id', hasUpdatedAt: false, hasCreatedBy: false },
  ],
];

/**
 * After entries return to empty books: put product stock and cleared opening balances back as they were
 * when the backup was made, and move document numbers past the restored ones.
 */
async function restoreBalances(
  actorUid: string,
  businessId: string,
  savedBusiness: unknown,
  collections: Record<string, unknown>
): Promise<void> {
  const saved = (name: string, idField: string) =>
    new Map(
      ((collections[name] as Record<string, unknown>[] | undefined) || []).map((r) => [String(r[idField]), r])
    );

  for (const [name, idField, field] of [
    ['products', 'id', 'currentStock'],
    ['accounts', 'id', 'openingBalance'],
    ['customers', 'customerId', 'openingBalance'],
    ['suppliers', 'supplierId', 'openingBalance'],
  ]) {
    const records = saved(name, idField);
    for (const current of await fetchTenantDocs(businessId, name, actorUid)) {
      const value = Number(records.get(current.ref.id)?.[field]);
      const now = Number(current.data[field]) || 0;
      if (!Number.isFinite(value) || value === now) continue;
      // A balance entered since the backup is kept.
      if (field === 'openingBalance' && now !== 0) continue;
      await updateDoc(current.ref, { [field]: value, updatedAt: serverTimestamp() });
    }
  }

  const sequences = (savedBusiness as { sequences?: Record<string, number> } | undefined)?.sequences;
  if (!sequences) return;
  const bizRef = doc(db, 'businesses', businessId);
  const merged: Record<string, number> = {
    ...((await getDoc(bizRef)).data()?.sequences as Record<string, number> | undefined),
  };
  for (const [type, next] of Object.entries(sequences)) {
    merged[type] = Math.max(Number(merged[type]) || 1, Number(next) || 1);
  }
  await updateDoc(bizRef, { sequences: merged, updatedAt: serverTimestamp() });
}

/**
 * Instalment plans, staff, salary, piece work and settings. Runs after the books so that payment vouchers are
 * already back. Only missing records are created; one that cannot be saved is reported, not fatal.
 */
async function restoreExtras(
  actorUid: string,
  businessId: string,
  backup: Record<string, unknown>
): Promise<{ restored: Record<string, number>; alreadyThere: number; notRestored: NotRestored[] }> {
  const collections = backup.collections as Record<string, unknown>;
  const restored: Record<string, number> = {};
  const notRestored: NotRestored[] = [];
  let alreadyThere = 0;
  const reasonOf = (error: unknown): SkipReason =>
    (error as { code?: string }).code === 'permission-denied' ? 'noPermission' : 'failed';
  const leftOut = (name: string, reason: SkipReason, count: number) => {
    const found = notRestored.find((n) => n.name === name && n.reason === reason);
    if (found) found.count += count;
    else notRestored.push({ name, reason, count });
  };
  const read = (name: string) => fetchTenantDocs(businessId, name, actorUid, getDocsFromServer);
  const idsOf = async (name: string) => new Set((await read(name)).map((d) => d.ref.id));

  for (const name of EXTRA_COLLECTIONS) {
    const records = collections[name];
    if (!Array.isArray(records) || records.length === 0) continue;
    try {
      const existing = (await read(name)).map((d) => ({ id: d.ref.id, data: d.data }));
      const vouchers = name === 'employees' || name === 'installmentPlans' ? new Set<string>() : await idsOf('vouchers');
      const accounts = name === 'installmentPlans' ? await idsOf('accounts') : new Set<string>();
      const plan = planExtraRecords(name, records, existing, vouchers, accounts);
      alreadyThere += plan.alreadyThere;
      for (const [reason, count] of Object.entries(plan.notRestored)) leftOut(name, reason as SkipReason, count);
      // One write each, so a single refused record does not take others with it.
      for (let i = 0; i < plan.write.length; i += 20) {
        const results = await Promise.allSettled(
          plan.write.slice(i, i + 20).map(({ id, data }) =>
            setDoc(doc(db, 'businesses', businessId, name, id), {
              ...data,
              businessId,
              userId: actorUid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          )
        );
        for (const result of results) {
          if (result.status === 'fulfilled') restored[name] = (restored[name] || 0) + 1;
          else leftOut(name, reasonOf(result.reason), 1);
        }
      }
    } catch (error) {
      leftOut(name, reasonOf(error), records.length);
    }
  }

  const saved = new Map(
    (Array.isArray(collections.preferences) ? (collections.preferences as Record<string, unknown>[]) : []).map((p) => [String(p?.id), p])
  );
  const preference = (id: string) => doc(db, 'businesses', businessId, 'preferences', id);

  for (const [id, label] of [['messaging', 'messageSettings'], ['budgets', 'budgets']] as const) {
    const settings = saved.get(id);
    if (!settings) continue;
    try {
      // Read and write in one step: settings saved meanwhile are never replaced.
      const created = await runTransaction(db, async (tx) => {
        if ((await tx.get(preference(id))).exists()) return false;
        tx.set(preference(id), { ...settingsFromBackup(id, settings), businessId, updatedAt: serverTimestamp() });
        return true;
      });
      if (created) restored[label] = 1;
      else alreadyThere++;
    } catch (error) {
      leftOut(label, reasonOf(error), 1);
    }
  }

  const deviceBranding = backup.deviceBranding as Record<string, unknown> | undefined;
  if (saved.has('branding') || Object.values(deviceBranding || {}).some(Boolean)) {
    const onDevice = {
      logo: getBusinessLogo,
      stamp: getBusinessStamp,
      signature: getBusinessSignature,
      signatory: getSignatoryName,
    };
    try {
      const found = await runTransaction(db, async (tx) => {
        const cloud = (await tx.get(preference('branding'))).data() || {};
        const patch = brandingFromBackup(saved.get('branding'), deviceBranding, cloud, (field) => Boolean(onDevice[field](businessId)));
        if (Object.keys(patch.cloud).length) {
          tx.set(preference('branding'), { ...patch.cloud, businessId, updatedAt: serverTimestamp() }, { merge: true });
        }
        return patch;
      });
      const items = { ...found.cloud, ...found.device };
      if (Object.keys(items).length) {
        applyCloudBranding(businessId, items);
        restored.branding = 1;
      } else if (found.alreadyThere) alreadyThere++;
    } catch (error) {
      leftOut('branding', reasonOf(error), 1);
    }
  }

  return { restored, alreadyThere, notRestored };
}

/**
 * Restores records from an exported BOOK GENIUS JSON backup non-destructively:
 * - Never overwrites or deletes existing documents (skips matching IDs).
 * - Commits collections in strict topological stage order to satisfy Firestore rules `existsAfter` dependencies.
 */
export async function restoreBusinessFromBackupJson(
  user: User,
  targetBusinessId: string,
  jsonText: string
): Promise<RestoreSummary> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonText) as Record<string, unknown>;
  } catch {
    throw new Error('Invalid JSON backup file. Please select a valid BOOK GENIUS backup snapshot.');
  }

  const collections = parsed?.collections as Record<string, unknown> | undefined;
  if (!collections || typeof collections !== 'object') {
    throw new Error('Backup file does not contain collections data.');
  }

  let restoredCount = 0;
  let skippedCount = 0;
  const countsByCollection: Record<string, number> = {};
  // A closed period refuses entries; say so before anything is half restored.
  const closedNow = String((await getDoc(doc(db, 'businesses', targetBusinessId))).data()?.closedThroughDate || '');
  if (closedNow) {
    const present = new Set((await fetchTenantDocs(targetBusinessId, 'journalEntries', user.uid)).map((d) => d.ref.id));
    const entries = (collections.journalEntries as { id?: string; date?: string }[] | undefined) || [];
    if (entries.some((e) => !present.has(String(e.id)) && String(e.date) <= closedNow)) {
      throw new Error(`The books are closed through ${closedNow}, and this backup would add entries inside that period.`);
    }
  }
  // Right after a reset the books are empty; only then may stock and balances be taken from the backup.
  const booksWereEmpty = (await fetchTenantDocs(targetBusinessId, 'vouchers', user.uid)).length === 0;

  for (const stage of RESTORE_STAGES) {
    let activeBatch = writeBatch(db);
    let opsInBatch = 0;
    // The rules look up each referenced parent, and one batch may only look up a limited number.
    const parents = new Set<string>();

    for (const meta of stage) {
      const rawList = collections[meta.name];
      if (!Array.isArray(rawList) || rawList.length === 0) continue;

      // The rules only allow lists filtered to this business.
      const existing = await fetchTenantDocs(targetBusinessId, meta.name, user.uid);
      const existingIds = new Set(existing.map((d) => d.ref.id));

      for (const entry of rawList) {
        if (!entry || typeof entry !== 'object') continue;
        const rec = { ...(entry as Record<string, unknown>) };
        const rawId = rec[meta.idField];
        if (typeof rawId !== 'string' || !rawId.trim()) {
          skippedCount++;
          continue;
        }
        const docId = rawId.trim();
        if (existingIds.has(docId)) {
          skippedCount++;
          continue;
        }
        existingIds.add(docId);

        rec[meta.idField] = docId;
        rec.businessId = targetBusinessId;
        rec.userId = user.uid;
        if (meta.hasCreatedBy) {
          rec.createdBy = user.uid;
        }
        rec.createdAt = serverTimestamp();
        if (meta.hasUpdatedAt) {
          rec.updatedAt = serverTimestamp();
        } else {
          delete rec.updatedAt;
        }

        // Remove empty optional enum strings that fail Firestore rules
        if (meta.name === 'expenses' && !rec.frequency) delete rec.frequency;
        if (meta.name === 'vouchers' && !rec.chequeStatus) delete rec.chequeStatus;
        if (meta.name === 'journalEntries' && !rec.chequeStatus) delete rec.chequeStatus;

        const parent = String(rec.voucherId || rec.productId || rec.accountId || '');
        if (opsInBatch > 0 && parent && !parents.has(parent) && parents.size >= 8) {
          await activeBatch.commit();
          activeBatch = writeBatch(db);
          opsInBatch = 0;
          parents.clear();
        }
        if (parent) parents.add(parent);

        activeBatch.set(doc(db, 'businesses', targetBusinessId, meta.name, docId), rec);
        opsInBatch++;
        restoredCount++;
        countsByCollection[meta.name] = (countsByCollection[meta.name] || 0) + 1;

        if (opsInBatch >= 350) {
          await activeBatch.commit();
          activeBatch = writeBatch(db);
          opsInBatch = 0;
          parents.clear();
        }
      }
    }

    if (opsInBatch > 0) {
      await activeBatch.commit();
    }
  }

  if (booksWereEmpty && countsByCollection.vouchers) {
    await restoreBalances(user.uid, targetBusinessId, parsed.business, collections);
    // Close the period again only after its entries are back.
    const closed = String((parsed.business as { closedThroughDate?: string } | undefined)?.closedThroughDate || '');
    if (closed) {
      await updateDoc(doc(db, 'businesses', targetBusinessId), { closedThroughDate: closed, updatedAt: serverTimestamp() });
    }
  }

  const extras = await restoreExtras(user.uid, targetBusinessId, parsed);
  for (const [name, count] of Object.entries(extras.restored)) {
    countsByCollection[name] = count;
    restoredCount += count;
  }
  skippedCount += extras.alreadyThere;

  if (restoredCount > 0) {
    const logId = generateSafeId('log');
    const logBatch = writeBatch(db);
    logBatch.set(doc(db, 'businesses', targetBusinessId, 'auditLogs', logId), {
      id: logId,
      userId: user.uid,
      businessId: targetBusinessId,
      action: 'RESTORE_JSON_BACKUP',
      entityType: 'Backup',
      entityId: logId,
      summary: sanitizeStr(
        `Non-destructive JSON restore imported ${restoredCount} records (${skippedCount} existing skipped)`,
        300
      ),
      createdAt: serverTimestamp(),
    });
    await logBatch.commit();
  }

  return { restoredCount, skippedCount, countsByCollection, notRestored: extras.notRestored };
}
