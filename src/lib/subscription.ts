/**
 * Free trial and access rules.
 *
 * The trial runs for TRIAL_DAYS from the day the account was created. Accounts that already existed
 * when this feature went live start their trial on ROLLOUT_DATE, so nobody is locked out the moment
 * it ships.
 *
 * Access PIN: people the owner trusts can unlock an account for good. The PIN itself is never in the
 * code: only its SHA-256 fingerprint is, in VITE_FREE_ACCESS_PIN_HASH (comma separated for more than
 * one PIN). Note this runs in the browser, so it keeps honest users in order; it is not a
 * replacement for a server-side check once real payments are connected.
 */
export const TRIAL_DAYS = 15;
export const ROLLOUT_DATE = '2026-12-06';

const DAY_MS = 86_400_000;

export interface AccessStatus {
  /** Can the user work in the app right now? */
  allowed: boolean;
  /** Why: still inside the trial, unlocked with a PIN, or expired. */
  reason: 'trial' | 'unlocked' | 'expired';
  /** Whole days of trial left (0 when expired or unlocked). */
  daysLeft: number;
}

export function computeAccess(params: {
  accountCreatedAt?: string | number | Date | null;
  now?: number;
  unlocked?: boolean;
}): AccessStatus {
  if (params.unlocked) return { allowed: true, reason: 'unlocked', daysLeft: 0 };
  const now = params.now ?? Date.now();
  const rollout = new Date(`${ROLLOUT_DATE}T00:00:00Z`).getTime();
  const created = params.accountCreatedAt ? new Date(params.accountCreatedAt).getTime() : NaN;
  // Unknown creation time: do not lock anybody out by mistake.
  const start = Number.isFinite(created) ? Math.max(created, rollout) : now;
  const endsAt = start + TRIAL_DAYS * DAY_MS;
  if (now < endsAt) {
    return { allowed: true, reason: 'trial', daysLeft: Math.max(1, Math.ceil((endsAt - now) / DAY_MS)) };
  }
  return { allowed: false, reason: 'expired', daysLeft: 0 };
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function isAccessPinValid(pin: string, allowedHashes: string | undefined): Promise<boolean> {
  const clean = pin.trim();
  if (!clean || !allowedHashes) return false;
  const hashes = allowedHashes
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (hashes.length === 0) return false;
  return hashes.includes(await sha256Hex(clean));
}

const unlockKey = (uid: string) => `hp-access-unlocked:${uid}`;

export function isUnlockedOnThisDevice(uid: string): boolean {
  try {
    return localStorage.getItem(unlockKey(uid)) === '1';
  } catch {
    return false;
  }
}

export function rememberUnlock(uid: string): void {
  try {
    localStorage.setItem(unlockKey(uid), '1');
  } catch {
    // Private browsing: it lasts until the page is closed only.
  }
}

/** Plans shown on the purchase screen. Prices are PKR per year and are placeholders until confirmed. */
export const PLAN_PRICES: Record<number, number> = {
  1: 24900,
  2: 44900,
  3: 59900,
  4: 74900,
  5: 89900,
};
