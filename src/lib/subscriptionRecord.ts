import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from './firebase';
import { paidUntilEnd } from './subscription';
import { normalizeDevices } from './deviceLimit';

export interface SubscriptionRecord {
  /** The date paid up to, from subscriptions/<account id>. Null when there is no valid record. */
  paidUntil: string | null;
  /** How many devices were paid for (1 when the owner has not set it). */
  devices: number;
  /** False until the first answer from the server (or a short wait), so a paying customer is never shown "expired" by mistake. */
  loaded: boolean;
}

interface Entry {
  count: number;
  unsubscribe: () => void;
  record: SubscriptionRecord;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setTimeout>;
}
const entries = new Map<string, Entry>();

/**
 * The owner's own note of what an account has paid for. Only the account itself can read it, and nobody can
 * write it from the app (see firestore.rules): the owner sets it in the Firebase console.
 * Before the rules are published, or without internet, the read fails and the account is simply treated as
 * "no paid record", exactly as before.
 */
export function useSubscriptionRecord(uid: string): SubscriptionRecord {
  const [record, setRecord] = useState<SubscriptionRecord>(() => entries.get(uid)?.record ?? { paidUntil: null, devices: 1, loaded: false });
  useEffect(() => {
    if (!uid) return;
    let entry = entries.get(uid);
    if (!entry) {
      const fresh: Entry = {
        count: 0,
        unsubscribe: () => undefined,
        record: { paidUntil: null, devices: 1, loaded: false },
        listeners: new Set(),
        timer: setTimeout(() => set(fresh, { ...fresh.record, loaded: true }), 4000),
      };
      const set = (e: Entry, next: SubscriptionRecord) => {
        e.record = next;
        e.listeners.forEach((l) => l());
      };
      fresh.unsubscribe = onSnapshot(
        doc(db, 'subscriptions', uid),
        (snap) => {
          // An empty answer from the phone's own copy is not final: wait for the server (or the 4 s limit).
          if (!snap.exists() && snap.metadata.fromCache) return;
          const value = snap.exists() ? String(snap.data()?.paidUntil ?? '') : '';
          clearTimeout(fresh.timer);
          set(fresh, { paidUntil: Number.isFinite(paidUntilEnd(value)) ? value.trim() : null, devices: normalizeDevices(snap.exists() ? snap.data()?.devices : 1), loaded: true });
        },
        () => {
          clearTimeout(fresh.timer);
          set(fresh, { paidUntil: null, devices: 1, loaded: true });
        }
      );
      entries.set(uid, fresh);
      entry = fresh;
    }
    const e = entry;
    const listener = () => setRecord(e.record);
    e.count += 1;
    e.listeners.add(listener);
    setRecord(e.record);
    return () => {
      e.listeners.delete(listener);
      e.count -= 1;
      if (e.count === 0) {
        clearTimeout(e.timer);
        e.unsubscribe();
        entries.delete(uid);
      }
    };
  }, [uid]);
  return uid ? record : { paidUntil: null, devices: 1, loaded: true };
}
