import { useEffect, useState } from 'react';
import { collection, doc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';

export const MAX_DEVICES = 20;
const DAY_MS = 86_400_000;
export const STALE_DAYS = 30;
const ID_KEY = 'hp-device-id';

export interface DeviceSlot {
  slot: string;
  deviceId: string;
  /** Milliseconds since 1970, or 0 when unknown. */
  lastSeen: number;
}

export interface DeviceStore {
  list(): Promise<DeviceSlot[]>;
  /** Writes (creates or refreshes) a place with the server time. Rejects when the rules refuse. */
  write(slot: string, deviceId: string): Promise<void>;
}

export type DeviceResult = 'ok' | 'full' | 'unknown';

/** How many devices were paid for, from the owner's note. Missing or odd values mean 1. */
export function normalizeDevices(value: unknown): number {
  const n = typeof value === 'number' ? Math.floor(value) : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, MAX_DEVICES);
}

/** A random id kept on this device only. */
export function getDeviceId(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): string {
  try {
    let id = storage.getItem(ID_KEY);
    if (!id || id.length < 8) {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      storage.setItem(ID_KEY, id);
    }
    return id;
  } catch {
    return 'volatile-' + Math.random().toString(16).slice(2, 18);
  }
}

/**
 * Takes (or keeps) one of the paid places for this device.
 * - already holds a place: refreshed at most once a day;
 * - otherwise the first free place up to `allowed`, else a place unused for 30 days;
 * - 'full' only when every paid place is used by other devices recently.
 * Anything unclear (no internet, rules not yet published) returns 'unknown' and the caller lets the person work.
 */
export async function claimDeviceSlot(store: DeviceStore, deviceId: string, allowed: number, now = Date.now(), retry = true): Promise<DeviceResult> {
  try {
    const slots = await store.list();
    const mine = slots.find((s) => s.deviceId === deviceId);
    if (mine) {
      if (now - mine.lastSeen > DAY_MS) await store.write(mine.slot, deviceId);
      return 'ok';
    }
    const byName = new Map(slots.map((s) => [s.slot, s]));
    for (let i = 1; i <= allowed; i++) {
      const name = `slot${i}`;
      const taken = byName.get(name);
      if (!taken) {
        await store.write(name, deviceId);
        return 'ok';
      }
    }
    for (let i = 1; i <= MAX_DEVICES; i++) {
      const taken = byName.get(`slot${i}`);
      if (taken && taken.lastSeen > 0 && now - taken.lastSeen > STALE_DAYS * DAY_MS) {
        await store.write(taken.slot, deviceId);
        return 'ok';
      }
    }
    return 'full';
  } catch (e) {
    // Refused: another device may have taken that place a moment ago. Look again once, so a real "full" is reported.
    if (retry && (e as { code?: string })?.code === 'permission-denied') return claimDeviceSlot(store, deviceId, allowed, now, false);
    return 'unknown';
  }
}

export function firestoreDeviceStore(uid: string): DeviceStore {
  return {
    async list() {
      const snap = await getDocs(collection(db, 'subscriptions', uid, 'devices'));
      return snap.docs.map((d) => {
        const data = d.data();
        const ts = data.lastSeen as { toMillis?: () => number } | undefined;
        return { slot: d.id, deviceId: String(data.deviceId ?? ''), lastSeen: ts?.toMillis ? ts.toMillis() : 0 };
      });
    },
    async write(slot, deviceId) {
      await setDoc(doc(db, 'subscriptions', uid, 'devices', slot), { deviceId, lastSeen: serverTimestamp() });
    },
  };
}

/**
 * Checks the device limit for a paid account. `enabled` is false for trial, PIN and expired accounts, which are
 * never limited. Returns 'checking' until the first answer; 'unknown' counts as allowed.
 */
export function useDeviceLimit(uid: string, enabled: boolean, devices: number): 'checking' | DeviceResult {
  const [result, setResult] = useState<'checking' | DeviceResult>('checking');
  useEffect(() => {
    if (!enabled || !uid) return;
    let cancelled = false;
    setResult('checking');
    claimDeviceSlot(firestoreDeviceStore(uid), getDeviceId(), devices).then((r) => {
      if (!cancelled) setResult(r);
    });
    return () => {
      cancelled = true;
    };
  }, [uid, enabled, devices]);
  return enabled ? result : 'ok';
}
