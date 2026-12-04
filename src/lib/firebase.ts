import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { PublicUser } from '../../shared/types';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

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
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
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

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export async function signInWithGooglePopup(): Promise<{
  idToken: string;
  uid: string;
  email: string;
  displayName: string;
}> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  if (!cred?.user?.uid) {
    throw new Error('Google sign-in did not return a valid user account.');
  }
  const idToken = await cred.user.getIdToken();
  if (!idToken) {
    throw new Error('Google sign-in did not return a valid ID token.');
  }
  return {
    idToken,
    uid: cred.user.uid,
    email: cred.user.email || '',
    displayName: cred.user.displayName || 'Creator',
  };
}

export async function syncUserProfileToFirestore(
  user: PublicUser | null | undefined
): Promise<void> {
  if (!user?.id || !auth.currentUser || auth.currentUser.uid !== user.id) return;
  try {
    await setDoc(
      doc(db, 'users', user.id),
      {
        id: user.id,
        email: user.email,
        name: user.name,
        is_admin: user.is_admin,
        credits: user.credits,
        personalCrStatus: user.personalCrStatus,
        ...(user.personalCrCookieSummary
          ? { personalCrCookieSummary: user.personalCrCookieSummary }
          : {}),
        ...(user.crayoKeyMasked ? { crayoKeyMasked: user.crayoKeyMasked } : {}),
        ...(user.crayoBaseUrl ? { crayoBaseUrl: user.crayoBaseUrl } : {}),
        remixDefaults: user.remixDefaults,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('Firestore profile sync skipped/warning:', err instanceof Error ? err.message : err);
  }
}

export async function signOutFirebase(): Promise<void> {
  try {
    await firebaseSignOut(auth);
  } catch {
    // Ignore if not signed into Firebase
  }
}
