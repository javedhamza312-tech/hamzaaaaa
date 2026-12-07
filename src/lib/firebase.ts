import { initializeApp } from 'firebase/app';
import { AppCheck, initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import { connectAuthEmulator, getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { Functions, getFunctions } from 'firebase/functions';
import firebaseConfig from '../../firebase-applet-config.json';
import { AUTH_DOMAIN_OVERRIDE, USE_REDIRECT_SIGN_IN } from './authConfig';

// Local testing against the Firebase emulators; compiled out of production builds.
const USE_EMULATORS = Boolean(import.meta.env?.DEV) && import.meta.env?.VITE_USE_EMULATORS === 'true';
const DATABASE_ID = USE_EMULATORS ? '(default)' : firebaseConfig.firestoreDatabaseId;

const app = initializeApp(
  USE_EMULATORS
    ? { ...firebaseConfig, projectId: 'demo-hisabui' }
    : // Only override on the matching host, so previews and localhost keep the default handler.
      USE_REDIRECT_SIGN_IN
      ? { ...firebaseConfig, authDomain: AUTH_DOMAIN_OVERRIDE }
      : firebaseConfig
);

function createFirestore(): Firestore {
  if (typeof window !== 'undefined') {
    try {
      return initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        DATABASE_ID
      );
    } catch {
      return getFirestore(app, DATABASE_ID);
    }
  }
  return getFirestore(app, DATABASE_ID);
}

export const db: Firestore = createFirestore();
export const auth = getAuth(app);
if (USE_EMULATORS) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8089);
}
export const googleAuthProvider = new GoogleAuthProvider();

const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
const functionsRegion = metaEnv?.VITE_FIREBASE_FUNCTIONS_REGION?.trim() || 'us-central1';
export const functions: Functions = getFunctions(app, functionsRegion);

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

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

// testConnection() is no longer run at start-up: it opened a database connection and sent a request for every
// visitor, even one who has not signed in yet, only to print a hint in the console.
