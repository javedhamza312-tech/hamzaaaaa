/**
 * Backup reminder: a note on this device that says how often the owner wants to be reminded to save a copy of
 * the books, and when a copy was last saved (downloaded, or sent to Dropbox). Nothing is stored in the database.
 */
export type ReminderEvery = 'off' | 'daily' | 'weekly';

const DAY_MS = 86_400_000;
const everyKey = (uid: string, businessId: string) => `hp-backup-reminder:${uid}:${businessId}`;
const lastKey = (uid: string, businessId: string) => `hp-last-backup:${uid}:${businessId}`;
const snoozeKey = (uid: string, businessId: string) => `hp-backup-snooze:${uid}:${businessId}`;

function read(key: string, storage: Storage | undefined = safeStorage('local')): string | null {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorage(kind: 'local' | 'session'): Storage | undefined {
  try {
    return kind === 'local' ? localStorage : sessionStorage;
  } catch {
    return undefined;
  }
}

export function getReminderEvery(uid: string, businessId: string): ReminderEvery {
  const value = read(everyKey(uid, businessId));
  return value === 'daily' || value === 'weekly' ? value : 'off';
}

export function setReminderEvery(uid: string, businessId: string, every: ReminderEvery): void {
  try {
    localStorage.setItem(everyKey(uid, businessId), every);
  } catch {
    // storage blocked: the reminder simply stays off
  }
}

/** Remember that a copy was just saved. */
export function markBackupDone(uid: string, businessId: string, at: Date = new Date()): void {
  try {
    localStorage.setItem(lastKey(uid, businessId), at.toISOString());
    safeStorage('session')?.removeItem(snoozeKey(uid, businessId));
  } catch {
    // ignore
  }
}

export function getLastBackupAt(uid: string, businessId: string): number | null {
  const ms = Date.parse(read(lastKey(uid, businessId)) || '');
  return Number.isFinite(ms) ? ms : null;
}

/** "Not now" for the rest of this visit. */
export function snoozeBackupReminder(uid: string, businessId: string): void {
  try {
    safeStorage('session')?.setItem(snoozeKey(uid, businessId), '1');
  } catch {
    // ignore
  }
}

export const isBackupReminderSnoozed = (uid: string, businessId: string): boolean =>
  read(snoozeKey(uid, businessId), safeStorage('session')) === '1';

export interface BackupDue {
  due: boolean;
  /** Whole days since the last copy; null when no copy was ever recorded on this device. */
  daysAgo: number | null;
}

/** Is a reminder due? `lastAt` is the newest copy known (milliseconds), or null. */
export function backupDue(every: ReminderEvery, lastAt: number | null, now: number = Date.now()): BackupDue {
  if (every === 'off') return { due: false, daysAgo: lastAt === null ? null : Math.max(0, Math.floor((now - lastAt) / DAY_MS)) };
  if (lastAt === null) return { due: true, daysAgo: null };
  const age = now - lastAt;
  const limit = (every === 'daily' ? 1 : 7) * DAY_MS;
  return { due: age >= limit, daysAgo: Math.max(0, Math.floor(age / DAY_MS)) };
}
