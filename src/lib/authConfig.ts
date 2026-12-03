/**
 * Which sign-in options are shown, controlled by environment variables so that a method only
 * appears after it has been enabled in the Firebase console (see AUTH_SETUP.md).
 */
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};

export const AUTH_FEATURES = {
  apple: env.VITE_AUTH_APPLE === 'true',
  email: env.VITE_AUTH_EMAIL === 'true',
  phone: env.VITE_AUTH_PHONE === 'true',
};

/** Domain that serves the Firebase sign-in handler for this app (empty = Firebase default). */
export const AUTH_DOMAIN_OVERRIDE = (env.VITE_FIREBASE_AUTH_DOMAIN || '').trim();

/** Redirect sign-in is only reliable when the handler is on the same domain as the page. */
export const USE_REDIRECT_SIGN_IN =
  typeof window !== 'undefined' && AUTH_DOMAIN_OVERRIDE !== '' && window.location.host === AUTH_DOMAIN_OVERRIDE;

/** Google refuses OAuth inside embedded Android web views (some in-app browsers). */
export const IS_EMBEDDED_ANDROID_BROWSER =
  typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent) && /; wv\)|FBAN|FBAV|Instagram|WhatsApp|Line\//i.test(navigator.userAgent);
