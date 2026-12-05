import { initializeApp, getApps, getApp } from 'firebase/app';
import { 
  getAuth, 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword,
  signOut,
  signInWithPopup,
  signInAnonymously,
  GoogleAuthProvider,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  sendPasswordResetEmail,
  deleteUser as deleteAuthUser
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  CACHE_SIZE_UNLIMITED,
  doc,
  getDocFromServer,
  waitForPendingWrites
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const resolvedProjectId = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_PROJECT_ID) || firebaseConfig.projectId;
const resolvedDatabaseId = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIRESTORE_DATABASE_ID) || firebaseConfig.firestoreDatabaseId;

export const resolvedFirebaseConfig = {
  ...firebaseConfig,
  projectId: resolvedProjectId,
  firestoreDatabaseId: resolvedDatabaseId
};

let appInstance: any = null;
let dbInstance: any = null;
let authInstance: any = null;
let googleProviderInstance: any = null;
let offlinePersistenceEnabled = false;

try {
  appInstance = getApps().length > 0 ? getApp() : initializeApp(resolvedFirebaseConfig);
  try {
    dbInstance = initializeFirestore(
      appInstance,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
          cacheSizeBytes: CACHE_SIZE_UNLIMITED
        })
      },
      resolvedDatabaseId
    );
    offlinePersistenceEnabled = true;
  } catch (persistenceErr) {
    console.warn("Persistent local cache unavailable, falling back to default Firestore cache:", persistenceErr);
    dbInstance = getFirestore(appInstance, resolvedDatabaseId);
  }
  authInstance = getAuth(appInstance);
  googleProviderInstance = new GoogleAuthProvider();
} catch (initErr) {
  console.error("Firebase initialization warning (safely caught):", initErr);
}

export const app = appInstance;
export const db = dbInstance;
export const auth = authInstance;
export const googleProvider = googleProviderInstance;
export const isOfflinePersistenceEnabled = offlinePersistenceEnabled;
export { waitForPendingWrites };

export { 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword,
  signOut,
  signInWithPopup,
  signInAnonymously,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  sendPasswordResetEmail,
  deleteAuthUser
};

/**
 * Creates a secondary Auth instance to avoid signing out the current user
 * when creating a new account (Firebase Auth SDK auto-signs-in the new user).
 */
export const getSecondaryAuth = () => {
  try {
    const existing = getApps().find((a) => a.name === 'SecondaryAdminAuth');
    const secondaryApp = existing || initializeApp(resolvedFirebaseConfig, 'SecondaryAdminAuth');
    return getAuth(secondaryApp);
  } catch (err) {
    console.warn("Could not create secondary auth instance:", err);
    return auth;
  }
};

// Connectivity check as required
async function testConnection() {
  if (!db) {
    console.warn("Firestore instance not initialized. Skipping connection test.");
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    console.log("Firestore connection test completed successfully.");
  } catch (error: any) {
    const errMsg = error instanceof Error ? error.message : String(error);
    const errCode = error?.code || '';
    if (errMsg.includes('the client is offline') || errMsg.includes('unavailable') || errMsg.includes('failed to connect')) {
      console.warn("Firestore is currently running in offline mode. Local caching will keep the system operational.");
    } else if (
      (errCode === 'permission-denied' || errMsg.includes('Missing or insufficient permissions')) &&
      !auth?.currentUser
    ) {
      // Expected before sign-in because /test/connection requires isSignedIn() in firestore.rules
      return;
    } else {
      console.error("Please check your Firebase configuration:", error);
    }
  }
}

testConnection();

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
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo: auth?.currentUser?.providerData?.map((provider: any) => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
