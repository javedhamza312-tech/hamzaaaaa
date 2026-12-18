/**
 * Sign-in options on the login page. All are shown; set VITE_AUTH_APPLE / _FACEBOOK / _EMAIL / _PHONE to
 * "false" to hide one. A method that is not yet enabled in the Firebase console tells the user
 * so when used (see AUTH_SETUP.md).
 */
import { isIosApp } from './appMode';

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};

export const AUTH_FEATURES = {
  apple: env.VITE_AUTH_APPLE !== 'false',
  // Facebook needs its own phone SDK inside the iPhone app, so it is left out there for now.
  facebook: env.VITE_AUTH_FACEBOOK !== 'false' && !isIosApp(),
  email: env.VITE_AUTH_EMAIL !== 'false',
  // Off until mobile sign-in is switched on in Firebase (SMS is paid); set VITE_AUTH_PHONE=true to show it.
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
