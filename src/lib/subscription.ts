/**
 * Free trial and access rules.
 *
 * The trial runs for TRIAL_DAYS from the day the account was created. Accounts that already existed
 * when this feature went live start their trial on ROLLOUT_DATE, so nobody is locked out the moment
 * it ships.
 *
 * Paid subscription: when someone pays, the owner writes the date they are paid up to (paidUntil, YYYY-MM-DD)
 * in that account's record in Firebase (subscriptions/<account id>). It is valid through the end of that day.
 * Customers can read their own record but never write it (see firestore.rules).
 *
 * Access PIN: people the owner trusts can unlock an account for good. The PIN itself is never in the
 * code: only its SHA-256 fingerprint is, in VITE_FREE_ACCESS_PIN_HASH (comma separated for more than
 * one PIN). Note this runs in the browser, so it keeps honest users in order; it is not a
 * replacement for a server-side check once real payments are connected.
 */
export const TRIAL_DAYS = 90; // 3 months
/** A plan price for people to read: whole rupees, no ".00" (accounting screens keep their two decimals). */
export function formatPlanPrice(amount: number): string {
  return `PKR ${Math.round(amount).toLocaleString('en-PK')}`;
}

export const ROLLOUT_DATE = '2026-12-06';
/**
 * Accounts created before this moment have no free trial any more: they need a subscription (paidUntil) or the PIN.
 * Accounts created after it get the normal TRIAL_DAYS.
 */
export const TRIAL_ENDED_FOR_ACCOUNTS_BEFORE = '2026-12-06T12:00:00Z';

const DAY_MS = 86_400_000;

export interface AccessStatus {
  /** Can the user work in the app right now? */
  allowed: boolean;
  /** Why: still inside the trial, paid, unlocked with a PIN, or expired. */
  reason: 'trial' | 'paid' | 'unlocked' | 'expired';
  /** Whole days of trial (or paid time) left; 0 when expired or unlocked. */
  daysLeft: number;
  /** The date paid up to, when the account has a valid paid record (also when it has run out). */
  paidUntil?: string;
  /** The moment this access ends (or ended): the end of the paid day, or the end of the trial. Absent for a PIN unlock. */
  endsAt?: number;
}

/** Moment a paidUntil date ends: the end of that day (UTC). NaN when it is not a real YYYY-MM-DD date. */
export function paidUntilEnd(paidUntil?: string | null): number {
  const s = (paidUntil || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
  const end = new Date(`${s}T23:59:59Z`).getTime();
  return Number.isFinite(end) ? end : NaN;
}

export function computeAccess(params: {
  accountCreatedAt?: string | number | Date | null;
  now?: number;
  unlocked?: boolean;
  paidUntil?: string | null;
}): AccessStatus {
  if (params.unlocked) return { allowed: true, reason: 'unlocked', daysLeft: 0 };
  const now = params.now ?? Date.now();
  const paidEnd = paidUntilEnd(params.paidUntil);
  const paid = Number.isFinite(paidEnd) ? { paidUntil: (params.paidUntil as string).trim() } : {};
  if (Number.isFinite(paidEnd) && now <= paidEnd) {
    return { allowed: true, reason: 'paid', daysLeft: Math.max(1, Math.ceil((paidEnd - now) / DAY_MS)), endsAt: paidEnd, ...paid };
  }
  const rollout = new Date(`${ROLLOUT_DATE}T00:00:00Z`).getTime();
  const created = params.accountCreatedAt ? new Date(params.accountCreatedAt).getTime() : NaN;
  // Unknown creation time: do not lock anybody out by mistake.
  const start = Number.isFinite(created) ? Math.max(created, rollout) : now;
  const endsAt = start + TRIAL_DAYS * DAY_MS;
  const existingBefore = new Date(TRIAL_ENDED_FOR_ACCOUNTS_BEFORE).getTime();
  const trialEnded = Number.isFinite(created) && created < existingBefore;
  if (!trialEnded && now < endsAt) {
    return { allowed: true, reason: 'trial', daysLeft: Math.max(1, Math.ceil((endsAt - now) / DAY_MS)), endsAt, ...paid };
  }
  // What ran out last: the paid period when there was one, otherwise the trial.
  const ranOut = Number.isFinite(paidEnd) ? paidEnd : trialEnded ? undefined : endsAt;
  return { allowed: false, reason: 'expired', daysLeft: 0, ...(ranOut ? { endsAt: ranOut } : {}), ...paid };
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

/** Plans shown on the purchase screen: PKR 12,000 per device per year. */
export const PLAN_PRICES: Record<number, number> = {
  1: 12000,
  2: 24000,
  3: 36000,
  4: 48000,
  5: 60000,
};
