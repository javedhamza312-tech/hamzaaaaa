/**
 * The Firebase app, sign-in (Auth) and App Check. Kept apart from firebase.ts, which adds the database, so the
 * sign-in page can open without downloading the database code first.
 */
import { initializeApp } from 'firebase/app';
import { AppCheck, initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import { connectAuthEmulator, getAuth, GoogleAuthProvider } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { AUTH_DOMAIN_OVERRIDE, USE_REDIRECT_SIGN_IN } from './authConfig';

// Local testing against the Firebase emulators; compiled out of production builds.
export const USE_EMULATORS = Boolean(import.meta.env?.DEV) && import.meta.env?.VITE_USE_EMULATORS === 'true';
export const DATABASE_ID = USE_EMULATORS ? '(default)' : firebaseConfig.firestoreDatabaseId;

export const app = initializeApp(
  USE_EMULATORS
    ? { ...firebaseConfig, projectId: 'demo-hisabui' }
    : // Only override on the matching host, so previews and localhost keep the default handler.
      USE_REDIRECT_SIGN_IN
      ? { ...firebaseConfig, authDomain: AUTH_DOMAIN_OVERRIDE }
      : firebaseConfig
);

export const auth = getAuth(app);
if (USE_EMULATORS) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}
export const googleAuthProvider = new GoogleAuthProvider();

const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
export interface AppCheckStatusInfo {
  enabled: boolean;
  provider: 'ReCaptchaV3Provider' | 'not_configured';
  projectId: string;
  storageBucket: string;
  firestoreDatabaseId: string;
}

let appCheckInstance: AppCheck | null = null;
let appCheckEnabled = false;

const recaptchaSiteKey =
  metaEnv?.VITE_FIREBASE_APP_CHECK_SITE_KEY?.trim() ||
  (typeof (firebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey === 'string'
    ? (firebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey!.trim()
    : '');

// A reCAPTCHA v3 site key is ~40 characters starting "6L". Anything else (e.g. a placeholder
// value in the hosting settings) would only produce failing background requests.
const hasValidSiteKey = /^6L[0-9A-Za-z_-]{30,}$/.test(recaptchaSiteKey);

if (typeof window !== 'undefined' && hasValidSiteKey && !USE_EMULATORS) {
  try {
    if (metaEnv?.VITE_FIREBASE_APP_CHECK_DEBUG === 'true') {
      (window as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN =
        true;
    }
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
    appCheckEnabled = true;
  } catch (err) {
    console.warn('Firebase App Check initialization skipped:', err);
  }
}

export function getAppCheckInstance(): AppCheck | null {
  return appCheckInstance;
}

export function getAppCheckStatus(): AppCheckStatusInfo {
  return {
    enabled: appCheckEnabled,
    provider: appCheckEnabled ? 'ReCaptchaV3Provider' : 'not_configured',
    projectId: firebaseConfig.projectId,
    storageBucket: firebaseConfig.storageBucket,
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
  };
}

