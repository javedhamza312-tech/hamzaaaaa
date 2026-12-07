/** Entry not yet confirmed by the server: it was just saved on this device, so it is the newest. */
export const UNKNOWN_TIME = Number.MAX_SAFE_INTEGER;

/** When an entry was saved, in milliseconds (UNKNOWN_TIME while the server has not confirmed it yet). */
export function savedAt(createdAt: unknown): number {
  const t = createdAt as { toMillis?: () => number; seconds?: number } | null | undefined;
  if (t && typeof t.toMillis === 'function') {
    const ms = t.toMillis();
    return Number.isFinite(ms) ? ms : UNKNOWN_TIME;
  }
  return t && typeof t.seconds === 'number' ? t.seconds * 1000 : UNKNOWN_TIME;
}
