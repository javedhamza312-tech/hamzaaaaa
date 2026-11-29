import { auth, FirestoreErrorInfo } from './firebase';

function extractInnerMessage(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<FirestoreErrorInfo>;
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      // ignore non-JSON braces
    }
  }
  return trimmed;
}

/**
 * Converts internal Firebase/Firestore errors (including serialized FirestoreErrorInfo JSON)
 * into clean, actionable, human-readable messages suitable for display in UI banners.
 * Never returns raw JSON, stack traces, or internal Firebase debug strings.
 */
export function getFriendlyErrorMessage(
  error: unknown,
  fallback = 'Something went wrong while saving your data. Please try again.'
): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';

  if (!raw) return fallback;

  const extracted = extractInnerMessage(raw);
  const lower = extracted.toLowerCase();

  if (
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission-denied') ||
    lower.includes('permission_denied')
  ) {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      return 'Please sign in to access and save your accounting records.';
    }
    if (currentUser.email && currentUser.emailVerified === false) {
      return 'Your email address needs verification before saving changes. Please sign in with a verified Google account.';
    }
    return 'Unable to save or access this record right now due to account permissions. Please refresh or sign in again.';
  }

  if (lower.includes('unauthenticated') || lower.includes('auth/user-token-expired')) {
    return 'Your session has expired. Please sign in again to continue.';
  }

  if (lower.includes('quota exceeded') || lower.includes('resource-exhausted')) {
    return 'Daily database usage limit reached. Please try again later or check your Firebase plan.';
  }

  if (
    lower.includes('client is offline') ||
    lower.includes('failed to get document because the client is offline') ||
    lower.includes('network-request-failed') ||
    lower.includes('unavailable')
  ) {
    return 'Unable to connect to the server. Please check your internet connection and try again.';
  }

  if (lower.includes('auth/popup-closed-by-user') || lower.includes('auth/cancelled-popup-request')) {
    return 'Sign-in was cancelled. Tap "Continue with Google" to try again.';
  }

  if (lower.includes('auth/popup-blocked')) {
    return 'Sign-in popup was blocked by your browser. Tap "Continue with Google" again — the app will open Google sign-in in this tab instead.';
  }

  if (lower.includes('not-found') || lower.includes('no document to update')) {
    return 'The requested record could not be found. Please refresh and try again.';
  }

  // Strip generic "FirebaseError:" / "Firebase: Error (...)" prefixes if any remain
  if (lower.includes('firebase')) {
    const cleaned = extracted
      .replace(/^FirebaseError:\s*/i, '')
      .replace(/^Firebase:\s*/i, '')
      .replace(/\s*\(auth\/[^)]+\)\.?$/i, '')
      .trim();
    return cleaned || fallback;
  }

  // Preserve clear user-facing business validation errors (duplicate numbers, totals, etc.)
  return extracted || fallback;
}
