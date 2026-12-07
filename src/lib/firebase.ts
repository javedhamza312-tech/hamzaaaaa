import { doc, Firestore, getDocFromServer, getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator } from 'firebase/firestore';
import { Functions, getFunctions } from 'firebase/functions';
import { app, auth, DATABASE_ID, USE_EMULATORS, googleAuthProvider } from './firebaseAuth';

// Sign-in and App Check live in firebaseAuth.ts (so the sign-in page loads without this file); re-exported here.
export { app, auth, googleAuthProvider, getAppCheckInstance, getAppCheckStatus } from './firebaseAuth';
export type { AppCheckStatusInfo } from './firebaseAuth';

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
if (USE_EMULATORS) {
  connectFirestoreEmulator(db, '127.0.0.1', 8089);
}

const metaEnvFn = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
const functionsRegion = metaEnvFn?.VITE_FIREBASE_FUNCTIONS_REGION?.trim() || 'us-central1';
export const functions: Functions = getFunctions(app, functionsRegion);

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
