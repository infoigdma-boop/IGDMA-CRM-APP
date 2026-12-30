import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import appletConfig from '../../firebase-applet-config.json';

export const BOOTSTRAP_ADMIN_EMAIL = (
  import.meta.env.VITE_BOOTSTRAP_ADMIN_EMAIL || 'info.igdma@gmail.com'
)
  .trim()
  .toLowerCase();

const envConfig = import.meta.env.VITE_FIREBASE_PROJECT_ID
  ? {
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      firestoreDatabaseId: import.meta.env.VITE_FIREBASE_DATABASE_ID || '(default)',
    }
  : appletConfig;

const firebaseOptions: FirebaseOptions = {
  projectId: envConfig.projectId,
  appId: envConfig.appId,
  apiKey: envConfig.apiKey,
  authDomain: envConfig.authDomain,
  storageBucket: envConfig.storageBucket,
  messagingSenderId: envConfig.messagingSenderId,
};

export const GOOGLE_WEB_CLIENT_ID = (
  import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID ||
  ('oAuthClientId' in envConfig && typeof envConfig.oAuthClientId === 'string'
    ? envConfig.oAuthClientId
    : '') ||
  (typeof appletConfig.oAuthClientId === 'string' ? appletConfig.oAuthClientId : '')
).trim();

export const firebaseConfigMeta = {
  projectId: envConfig.projectId,
  firestoreDatabaseId: envConfig.firestoreDatabaseId,
  authDomain: envConfig.authDomain,
};

export const app = initializeApp(firebaseOptions);
export const db = getFirestore(app, envConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreErrorMessage(
  err: unknown,
  fallback = 'Could not save changes. Please try again.',
): string {
  const rawMsg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  let extracted = rawMsg.trim();
  if (extracted.startsWith('{')) {
    try {
      const parsed = JSON.parse(extracted) as { error?: unknown };
      if (typeof parsed?.error === 'string' && parsed.error.trim()) {
        extracted = parsed.error.trim();
      }
    } catch {
      // keep raw message
    }
  }
  const lower = extracted.toLowerCase();
  if (lower.includes('permission') || lower.includes('permission-denied')) {
    return 'Permission denied while saving. Please sign out and sign back in, then try again.';
  }
  if (lower.includes('offline') || lower.includes('unavailable')) {
    return 'You appear to be offline. Reconnect to the internet and try again.';
  }
  return extracted.replace(/^Firebase:\s*/i, '').replace(/^FirebaseError:\s*/i, '') || fallback;
}

let connectionTested = false;
export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
