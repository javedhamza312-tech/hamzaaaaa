/**
 * Keeps the business's logo, stamp, signature and signatory name the same on every device. The copy on the
 * device stays the one the app reads (so printing works offline); this keeps it and the business's copy
 * (businesses/{id}/preferences/branding) up to date. Each item carries the time it was last changed and the
 * newer one wins, so an old picture on one device never replaces a newer one from another.
 */
import { doc, onSnapshot, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import { BRANDING_CHANGED, applyCloudBranding, brandingToUpload } from './brandingStorage';

/** Returns a function that stops the syncing. Members without manageBusiness only receive. */
export function startBrandingSync(businessId: string, canUpload: boolean): () => void {
  const ref = doc(db, 'businesses', businessId, 'preferences', 'branding');

  // Read and write in one step, so a change made meanwhile elsewhere is not overwritten. Fails quietly when
  // offline or when the database rules do not allow it yet; it is tried again on the next change or visit.
  const upload = () => {
    if (!canUpload) return;
    void runTransaction(db, async (tx) => {
      const patch = brandingToUpload(businessId, (await tx.get(ref)).data() || {});
      if (patch) tx.set(ref, { ...patch, businessId, updatedAt: serverTimestamp() }, { merge: true });
    }).catch(() => undefined);
  };

  const unsubscribe = onSnapshot(
    ref,
    { includeMetadataChanges: true },
    (snap) => {
      const cloud = snap.data() || {};
      applyCloudBranding(businessId, cloud);
      // Only the server can say what is missing there.
      if (!snap.metadata.fromCache && brandingToUpload(businessId, cloud)) upload();
    },
    () => undefined
  );
  const changed = (event: Event) => {
    if ((event as CustomEvent<string>).detail === businessId) upload();
  };
  window.addEventListener(BRANDING_CHANGED, changed);
  return () => {
    unsubscribe();
    window.removeEventListener(BRANDING_CHANGED, changed);
  };
}
