import type { User } from 'firebase/auth';
import { completePendingLink, type PendingLink, pendingLinkFromError } from './authCore';

const PENDING_LINK_KEY = 'hisabpro_pending_provider_link';
export function savePendingLink(error: unknown): void {
  const pending = pendingLinkFromError(error);
  if (!pending) return;
  try {
    sessionStorage.setItem(PENDING_LINK_KEY, JSON.stringify(pending));
  } catch {
    // storage unavailable: the user can add the method later under More
  }
}
/** Finishes linking a second provider after the user signed in the way they did before. */
export async function applyPendingLink(user: User): Promise<void> {
  let pending: PendingLink | null = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(PENDING_LINK_KEY) || 'null');
  } catch {
    return;
  }
  if (!pending) return;
  if (await completePendingLink(user, pending)) sessionStorage.removeItem(PENDING_LINK_KEY);
}

