/**
 * Deletes the signed-in account and its own records at once. There is no way back.
 *
 * The security rules allow these deletes only to the owner of the records, only after the account has written
 * its deletion request, and only shortly after it signed in (see "Self-service account deletion" in
 * firestore.rules). The sign-in itself is removed last, so a run that was cut short can simply be run again.
 */
import { deleteUser, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  Firestore,
  getDocFromServer,
  getDocsFromServer,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  DocumentReference,
} from 'firebase/firestore';

/** The rules allow 15 minutes; asking for 10 leaves time to finish. */
export const RECENT_SIGN_IN_MS = 10 * 60 * 1000;

/** Every collection kept under businesses/{id}. A new one must be added here (the unit test checks the rules). */
export const BUSINESS_COLLECTIONS = [
  'accounts', 'customers', 'suppliers', 'warehouses', 'expenses', 'taxProfiles', 'taxRates', 'categories',
  'products', 'vouchers', 'invoices', 'transactions', 'proformaInvoices', 'quotations', 'estimates',
  'deliveryChallans', 'salesOrders', 'purchaseOrders', 'recurringInvoices', 'installmentPlans', 'employees',
  'salaryPayments', 'pieceRecords', 'salarySlips', 'portalLinks', 'invoiceTemplates', 'preferences',
  'invoiceItems', 'invoiceTaxes', 'payments', 'journalEntries', 'stockMovements', 'auditLogs', 'backups',
  'members',
] as const;

export async function signedInRecently(user: User): Promise<boolean> {
  const { authTime } = await user.getIdTokenResult(true);
  return Date.now() - Date.parse(authTime) < RECENT_SIGN_IN_MS;
}

async function deleteAll(db: Firestore, refs: DocumentReference[]): Promise<void> {
  for (let i = 0; i < refs.length; i += 100) {
    const batch = writeBatch(db);
    refs.slice(i, i + 100).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
}

/** For extras that may already be gone: their absence must not stop the deletion. */
const ignoreMissing = (ref: DocumentReference) => deleteDoc(ref).catch(() => undefined);

export async function deleteMyAccount(db: Firestore, user: User): Promise<void> {
  const uid = user.uid;

  const marker = doc(db, 'deletionRequests', uid);
  if (!(await getDocFromServer(marker)).exists()) {
    await setDoc(marker, { uid, email: '', status: 'pending', requestedAt: serverTimestamp() });
  }

  const owned = new Set<string>();
  for (const field of ['userId', 'ownerId']) {
    const found = await getDocsFromServer(query(collection(db, 'businesses'), where(field, '==', uid)));
    found.docs.forEach((d) => owned.add(d.id));
  }
  const memberships = await getDocsFromServer(
    query(collection(db, 'users', uid, 'businessMemberships'), where('userId', '==', uid)),
  );

  for (const businessId of owned) {
    const links = await getDocsFromServer(collection(db, 'businesses', businessId, 'portalLinks'));
    for (const link of links.docs) {
      const token = String(link.data().token || '');
      if (token) await ignoreMissing(doc(db, 'customerPortals', token));
    }

    const members = await getDocsFromServer(collection(db, 'businesses', businessId, 'members'));
    for (const member of members.docs) {
      if (member.id !== uid) await ignoreMissing(doc(db, 'users', member.id, 'businessMemberships', businessId));
    }

    for (const name of BUSINESS_COLLECTIONS) {
      const found = await getDocsFromServer(collection(db, 'businesses', businessId, name));
      await deleteAll(db, found.docs.map((d) => d.ref));
    }
  }

  const invites = await getDocsFromServer(query(collection(db, 'businessInvites'), where('ownerId', '==', uid)));
  await deleteAll(db, invites.docs.map((d) => d.ref));

  // The business documents go after their contents: the rules read them to know who the owner is.
  await deleteAll(db, [...owned].map((id) => doc(db, 'businesses', id)));

  // Leave the businesses of other people; their books stay theirs.
  for (const membership of memberships.docs) {
    if (!owned.has(membership.id)) await ignoreMissing(doc(db, 'businesses', membership.id, 'members', uid));
  }
  await deleteAll(db, memberships.docs.map((d) => d.ref));
  await deleteDoc(doc(db, 'users', uid));

  await deleteUser(user);
}
