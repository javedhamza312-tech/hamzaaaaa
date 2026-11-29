import { initializeApp } from 'firebase/app';
import { AppCheck, initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { Functions, getFunctions } from 'firebase/functions';
import { FirebaseStorage, getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

// Optional: serve Firebase Auth from the app's own domain (e.g. "hamzaaaaa.vercel.app").
// Safari/iOS blocks the cross-site storage that sign-in redirects through *.firebaseapp.com
// rely on; vercel.json proxies /__/auth/* to Firebase so the handler runs same-origin.
// Only set this after adding https://<domain>/__/auth/handler to the OAuth client's
// authorized redirect URIs in Google Cloud Console (see DEPLOYMENT_AUTH.md).
const authDomainOverride = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_FIREBASE_AUTH_DOMAIN || ''
).trim();

const app = initializeApp(
  authDomainOverride ? { ...firebaseConfig, authDomain: authDomainOverride } : firebaseConfig
);

/** Phones and in-app browsers (WhatsApp, Instagram, Facebook…) block or mishandle OAuth popups. */
export function shouldUseRedirectSignIn(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobile = /iPhone|iPad|iPod|Android/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const isInApp = /FBAN|FBAV|Instagram|WhatsApp|Line\/|; wv\)|GSA\//i.test(ua);
  return isMobile || isInApp;
}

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
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db: Firestore = createFirestore();
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
export const storage: FirebaseStorage = getStorage(app);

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

if (typeof window !== 'undefined' && recaptchaSiteKey) {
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

if (typeof window !== 'undefined') {
  testConnection();
}
