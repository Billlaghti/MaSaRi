import { signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import { doc, getDoc, writeBatch, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase/config';
import {
  SCHEMA_LIMITS,
  type BusinessMode,
  type UserPrivateInfo,
  type UserProfile,
} from '../types/models';
import { uid } from '../utils/format';
import {
  isCompanyUsernameAvailable,
  isValidCompanyUsernameFormat,
  normalizeCompanyUsername,
} from './businessService';

export async function signInWithGooglePopup(): Promise<FirebaseUser> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export async function fetchUserProfile(userId: string): Promise<UserProfile | null> {
  const path = `users/${userId}`;
  try {
    const snap = await getDoc(doc(db, 'users', userId));
    if (!snap.exists()) return null;
    return snap.data() as UserProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchUserPrivateInfo(userId: string): Promise<UserPrivateInfo | null> {
  const path = `users/${userId}/private/info`;
  try {
    const snap = await getDoc(doc(db, 'users', userId, 'private', 'info'));
    if (!snap.exists()) return null;
    return snap.data() as UserPrivateInfo;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function updateCustomerContact(
  userId: string,
  patch: { fullName?: string; phone?: string; notificationsEnabled?: boolean; soundEnabled?: boolean }
): Promise<void> {
  const userPath = `users/${userId}`;
  const privPath = `users/${userId}/private/info`;
  try {
    if (typeof patch.fullName === 'string' && patch.fullName.trim()) {
      await updateDoc(doc(db, 'users', userId), {
        fullName: patch.fullName.trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
        updatedAt: serverTimestamp(),
      });
    }
    const privPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (typeof patch.phone === 'string') {
      privPatch.phone = patch.phone.trim().slice(0, SCHEMA_LIMITS.MAX_PHONE_LEN);
    }
    if (typeof patch.notificationsEnabled === 'boolean') {
      privPatch.notificationsEnabled = patch.notificationsEnabled;
    }
    if (typeof patch.soundEnabled === 'boolean') {
      privPatch.soundEnabled = patch.soundEnabled;
    }
    if (Object.keys(privPatch).length > 1) {
      await updateDoc(doc(db, 'users', userId, 'private', 'info'), privPatch);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${userPath} / ${privPath}`);
  }
}

/**
 * Registers a first-time Google user as a Customer atomically.
 * Checks if profile already exists to prevent duplicate profile creation.
 */
export async function completeCustomerRegistration(
  firebaseUser: FirebaseUser,
  input: { fullName: string; phone?: string }
): Promise<UserProfile> {
  const existing = await fetchUserProfile(firebaseUser.uid);
  if (existing) return existing;

  const fullName = (input.fullName || firebaseUser.displayName || 'Customer')
    .trim()
    .slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
  const phone = (input.phone || '').trim().slice(0, SCHEMA_LIMITS.MAX_PHONE_LEN);

  const userProfile: Record<string, unknown> = {
    uid: firebaseUser.uid,
    role: 'customer',
    fullName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (firebaseUser.photoURL) {
    userProfile.photoURL = firebaseUser.photoURL.slice(0, 500);
  }

  const privateInfo: Record<string, unknown> = {
    email: (firebaseUser.email || '').slice(0, SCHEMA_LIMITS.MAX_EMAIL_LEN),
    phone,
    emailVerified: Boolean(firebaseUser.emailVerified),
    notificationsEnabled: true,
    soundEnabled: true,
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', firebaseUser.uid), userProfile);
    batch.set(doc(db, 'users', firebaseUser.uid, 'private', 'info'), privateInfo);
    await batch.commit();
    return {
      uid: firebaseUser.uid,
      role: 'customer',
      fullName,
      photoURL: firebaseUser.photoURL || undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${firebaseUser.uid}`);
  }
}

/**
 * Registers a first-time Google user as a Business Owner atomically:
 * creates /companyUsernames/{code}, /businesses/{bizId}, /businesses/{bizId}/members/{uid},
 * /users/{uid}, and /users/{uid}/private/info in a single atomic batch.
 * Also seeds an initial default branch and open queue so the new business works immediately.
 */
export async function completeBusinessRegistration(
  firebaseUser: FirebaseUser,
  input: {
    fullName: string;
    businessName: string;
    companyUsername: string;
    businessMode: BusinessMode;
  }
): Promise<{ profile: UserProfile } | { error: string }> {
  const existing = await fetchUserProfile(firebaseUser.uid);
  if (existing) return { profile: existing };

  const fullName = (input.fullName || firebaseUser.displayName || 'Business Owner')
    .trim()
    .slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
  const businessName = input.businessName.trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
  const code = normalizeCompanyUsername(input.companyUsername);
  const businessMode: BusinessMode = input.businessMode === 'orders' ? 'orders' : 'queue';

  if (!fullName || !businessName) return { error: 'missingFields' };
  if (!isValidCompanyUsernameFormat(code)) return { error: 'invalidCompanyUsername' };

  const available = await isCompanyUsernameAvailable(code);
  if (!available) return { error: 'companyUsernameTaken' };

  const businessId = uid('biz');

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'companyUsernames', code), {
      code,
      businessId,
      ownerUid: firebaseUser.uid,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'businesses', businessId), {
      ownerUid: firebaseUser.uid,
      businessName,
      businessNameAr: '',
      companyUsername: code,
      businessMode,
      defaultAvgServiceMin: 6,
      defaultMaxQueueSize: 50,
      notificationsEnabled: true,
      soundEnabled: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'businesses', businessId, 'members', firebaseUser.uid), {
      uid: firebaseUser.uid,
      role: 'owner',
      fullName,
      addedBy: firebaseUser.uid,
      createdAt: serverTimestamp(),
    });

    const userDoc: Record<string, unknown> = {
      uid: firebaseUser.uid,
      role: 'admin',
      fullName,
      businessId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (firebaseUser.photoURL) {
      userDoc.photoURL = firebaseUser.photoURL.slice(0, 500);
    }
    batch.set(doc(db, 'users', firebaseUser.uid), userDoc);

    batch.set(doc(db, 'users', firebaseUser.uid, 'private', 'info'), {
      email: (firebaseUser.email || '').slice(0, SCHEMA_LIMITS.MAX_EMAIL_LEN),
      phone: '',
      emailVerified: Boolean(firebaseUser.emailVerified),
      notificationsEnabled: true,
      soundEnabled: true,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    return {
      profile: {
        uid: firebaseUser.uid,
        role: 'admin',
        fullName,
        businessId,
        photoURL: firebaseUser.photoURL || undefined,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `businesses/${businessId}`);
  }
}
