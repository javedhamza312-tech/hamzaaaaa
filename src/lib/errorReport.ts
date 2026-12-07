import { auth } from './firebaseAuth';
import { mainScriptOf } from './newVersion';

/**
 * Sends the errors real users hit to the owner's own database (clientErrors), so they can be fixed
 * without waiting for someone to complain. Only what is needed to find the problem is kept: the error text,
 * where in the app it happened, and the browser. No accounting data, names or amounts are sent.
 * Read them in the Firebase console (Firestore > clientErrors); the app itself can never read them back.
 */
const MAX_PER_SESSION = 15;
const seen = new Set<string>();
let sent = 0;

/** Noise that is not a fault in the app. */
const IGNORED = /ResizeObserver|Script error|Non-Error promise rejection|network error|Failed to fetch|offline|ERR_NETWORK|unavailable|AbortError|The user aborted|quota/i;

const clip = (value: unknown, max: number): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function shouldReport(message: string): boolean {
  if (!message || IGNORED.test(message)) return false;
  if (seen.has(message) || sent >= MAX_PER_SESSION) return false;
  return true;
}

export function reportClientError(error: unknown, where = ''): void {
  try {
    const user = auth.currentUser;
    if (!user) return;
    const err = error as { message?: unknown; stack?: unknown; code?: unknown } | undefined;
    const message = clip(err?.code ? `${err.code}: ${err.message ?? ''}` : (err?.message ?? error), 400);
    if (!shouldReport(message)) return;
    seen.add(message);
    sent++;
    const id = `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const script = mainScriptOf(Array.from(document.scripts).map((s) => s.src).join(' '));
    const report = {
      uid: user.uid,
      message,
      stack: clip(err?.stack, 1800),
      path: clip(`${where ? `${where} ` : ''}${location.pathname}`, 200),
      agent: clip(navigator.userAgent, 200),
      version: clip(script || 'dev', 40),
    };
    // The database code is only fetched when there is something to send (a signed-in user hit a real error),
    // so the sign-in page never has to download it just to be able to report.
    void Promise.all([import('firebase/firestore'), import('./firebase')])
      .then(([{ doc, serverTimestamp, setDoc }, { db }]) => setDoc(doc(db, 'clientErrors', id), { ...report, at: serverTimestamp() }))
      .catch(() => undefined);
  } catch {
    // Reporting must never cause a problem of its own.
  }
}

/** Call once at start-up. */
export function startErrorReporting(): void {
  window.addEventListener('error', (e) => reportClientError(e.error ?? e.message, 'window'));
  window.addEventListener('unhandledrejection', (e) => reportClientError(e.reason, 'promise'));
}
