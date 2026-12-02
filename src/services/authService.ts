import {
  createUserWithEmailAndPassword,
  deleteUser,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import { doc, getDoc, updateDoc, writeBatch, serverTimestamp } from 'firebase/firestore';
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

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeUsername(value: string): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, SCHEMA_LIMITS.MAX_USERNAME_LEN);
}

export function isValidUsernameFormat(value: string): boolean {
  return SCHEMA_LIMITS.USERNAME_PATTERN.test(normalizeUsername(value));
}

export function isValidEmailFormat(value: string): boolean {
  const clean = (value || '').trim();
  return clean.length >= 3 && clean.length <= SCHEMA_LIMITS.MAX_EMAIL_LEN && EMAIL_PATTERN.test(clean);
}

export function validateRegistrationInput(input: {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
}): string | null {
  const cleanUsername = normalizeUsername(input.username);
  if (!isValidUsernameFormat(cleanUsername)) {
    return 'invalidUsernameFormat';
  }
  if (!isValidEmailFormat(input.email)) {
    return 'authInvalidEmail';
  }
  if (!input.password || input.password.length < 6) {
    return 'authWeakPassword';
  }
  if (input.password !== input.confirmPassword) {
    return 'passwordMismatch';
  }
  return null;
}

export function validateBusinessRegistrationInput(input: {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
  fullName: string;
  businessName: string;
  companyUsername: string;
}): string | null {
  const baseError = validateRegistrationInput(input);
  if (baseError) return baseError;
  if (!input.fullName.trim() || !input.businessName.trim()) {
    return 'missingFields';
  }
  const code = normalizeCompanyUsername(input.companyUsername);
  if (!isValidCompanyUsernameFormat(code)) {
    return 'invalidCompanyUsername';
  }
  return null;
}

export function mapFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error || '');
  const key = code || msg;

  switch (key) {
    case 'missingFields':
      return 'missingFields';
    case 'invalidUsernameFormat':
      return 'invalidUsernameFormat';
    case 'usernameTaken':
      return 'usernameTaken';
    case 'invalidCompanyUsername':
      return 'invalidCompanyUsername';
    case 'companyUsernameTaken':
      return 'companyUsernameTaken';
    case 'passwordMismatch':
      return 'passwordMismatch';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-login-credentials':
      return 'authInvalidCredentials';
    case 'auth/invalid-email':
    case 'auth/missing-email':
      return 'authInvalidEmail';
    case 'auth/missing-password':
      return 'missingFields';
    case 'auth/email-already-in-use':
    case 'auth/email-already-exists':
      return 'authEmailAlreadyInUse';
    case 'auth/weak-password':
      return 'authWeakPassword';
    case 'auth/too-many-requests':
      return 'authTooManyRequests';
    case 'auth/network-request-failed':
      return 'authNetworkError';
    case 'auth/user-disabled':
      return 'authUserDisabled';
    case 'auth/operation-not-allowed':
      return 'authEmailPasswordDisabled';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'authPopupCancelled';
    case 'auth/popup-blocked':
      return 'authPopupBlocked';
    case 'auth/account-exists-with-different-credential':
    case 'auth/credential-already-in-use':
      return 'authAccountConflict';
    case 'auth/requires-recent-login':
      return 'authRecentLoginRequired';
    default:
      if (msg.includes('invalid-credential') || msg.includes('user-not-found')) {
        return 'authInvalidCredentials';
      }
      if (msg.includes('network-request-failed')) {
        return 'authNetworkError';
      }
      return 'authGenericError';
  }
}

export async function isUsernameAvailable(usernameInput: string): Promise<boolean> {
  const username = normalizeUsername(usernameInput);
  if (!isValidUsernameFormat(username)) return false;
  const path = `usernames/${username}`;
  try {
    const snap = await getDoc(doc(db, 'usernames', username));
    return !snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function resolveLoginEmail(identifier: string): Promise<string> {
  const raw = (identifier || '').trim();
  if (!raw) {
    throw Object.assign(new Error('Missing credentials'), { code: 'auth/invalid-credential' });
  }
  if (raw.includes('@')) {
    const cleanEmail = raw.toLowerCase();
    if (!isValidEmailFormat(cleanEmail)) {
      throw Object.assign(new Error('Invalid email'), { code: 'auth/invalid-email' });
    }
    return cleanEmail;
  }

  const username = normalizeUsername(raw);
  if (!isValidUsernameFormat(username)) {
    throw Object.assign(new Error('Invalid credentials'), { code: 'auth/invalid-credential' });
  }

  const snap = await getDoc(doc(db, 'usernames', username));
  if (!snap.exists()) {
    throw Object.assign(new Error('Invalid credentials'), { code: 'auth/user-not-found' });
  }
  const email = String(snap.data()?.email || '').trim().toLowerCase();
  if (!email) {
    throw Object.assign(new Error('Invalid credentials'), { code: 'auth/user-not-found' });
  }
  return email;
}

export async function signInWithCredentials(
  identifier: string,
  password: string
): Promise<FirebaseUser> {
  if (!identifier.trim() || !password) {
    throw Object.assign(new Error('Missing credentials'), { code: 'auth/invalid-credential' });
  }
  const email = await resolveLoginEmail(identifier);
  const result = await signInWithEmailAndPassword(auth, email, password);
  return result.user;
}

export async function signInWithGooglePopup(): Promise<FirebaseUser> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

/**
 * Registers a standard Customer account via Firebase Email & Password.
 * Normal login and registration do NOT force email verification.
 * Public registration strictly enforces `role: 'customer'` and rejects admin escalation.
 */
export async function registerWithEmailPassword(input: {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
  fullName?: string;
  phone?: string;
}): Promise<{ user: FirebaseUser; profile: UserProfile }> {
  const validationError = validateRegistrationInput(input);
  if (validationError) {
    throw Object.assign(new Error(validationError), { code: validationError });
  }

  const cleanUsername = normalizeUsername(input.username);
  const cleanEmail = input.email.trim().toLowerCase().slice(0, SCHEMA_LIMITS.MAX_EMAIL_LEN);
  const cleanFullName = (input.fullName || cleanUsername)
    .trim()
    .slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
  const cleanPhone = (input.phone || '').trim().slice(0, SCHEMA_LIMITS.MAX_PHONE_LEN);

  const available = await isUsernameAvailable(cleanUsername);
  if (!available) {
    throw Object.assign(new Error('usernameTaken'), { code: 'usernameTaken' });
  }

  const cred = await createUserWithEmailAndPassword(auth, cleanEmail, input.password);
  const firebaseUser = cred.user;

  try {
    await updateProfile(firebaseUser, { displayName: cleanFullName }).catch(() => undefined);

    const batch = writeBatch(db);
    batch.set(doc(db, 'usernames', cleanUsername), {
      username: cleanUsername,
      email: cleanEmail,
      uid: firebaseUser.uid,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'users', firebaseUser.uid), {
      uid: firebaseUser.uid,
      role: 'customer',
      username: cleanUsername,
      fullName: cleanFullName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'users', firebaseUser.uid, 'private', 'info'), {
      email: cleanEmail,
      phone: cleanPhone,
      emailVerified: Boolean(firebaseUser.emailVerified),
      notificationsEnabled: true,
      soundEnabled: true,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    return {
      user: firebaseUser,
      profile: {
        uid: firebaseUser.uid,
        role: 'customer',
        username: cleanUsername,
        fullName: cleanFullName,
      },
    };
  } catch (err) {
    // Roll back Auth user if Firestore persistence fails so duplicate/orphaned auth entries do not remain
    await deleteUser(firebaseUser).catch(() => undefined);
    throw err;
  }
}

/**
 * Registers a Business (Administrator) account via Firebase Email & Password and atomically
 * provisions its brand-new company, @companyUsername reservation, and owner profile.
 */
export async function registerBusinessWithEmailPassword(input: {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
  fullName: string;
  businessName: string;
  companyUsername: string;
  businessMode: BusinessMode;
}): Promise<{ user: FirebaseUser; profile: UserProfile }> {
  const validationError = validateBusinessRegistrationInput(input);
  if (validationError) {
    throw Object.assign(new Error(validationError), { code: validationError });
  }

  const cleanUsername = normalizeUsername(input.username);
  const cleanEmail = input.email.trim().toLowerCase().slice(0, SCHEMA_LIMITS.MAX_EMAIL_LEN);
  const cleanFullName = input.fullName.trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
  const code = normalizeCompanyUsername(input.companyUsername);

  const [usernameFree, companyFree] = await Promise.all([
    isUsernameAvailable(cleanUsername),
    isCompanyUsernameAvailable(code),
  ]);
  if (!usernameFree) {
    throw Object.assign(new Error('usernameTaken'), { code: 'usernameTaken' });
  }
  if (!companyFree) {
    throw Object.assign(new Error('companyUsernameTaken'), { code: 'companyUsernameTaken' });
  }

  const cred = await createUserWithEmailAndPassword(auth, cleanEmail, input.password);
  const firebaseUser = cred.user;

  try {
    await updateProfile(firebaseUser, { displayName: cleanFullName }).catch(() => undefined);
    const res = await completeBusinessRegistration(firebaseUser, {
      fullName: cleanFullName,
      username: cleanUsername,
      businessName: input.businessName,
      companyUsername: code,
      businessMode: input.businessMode,
    });
    if ('error' in res) {
      throw Object.assign(new Error(res.error), { code: res.error });
    }
    return { user: firebaseUser, profile: res.profile };
  } catch (err) {
    await deleteUser(firebaseUser).catch(() => undefined);
    throw err;
  }
}

export async function sendVerificationEmailToCurrentUser(): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required');
  await sendEmailVerification(user);
}

export async function syncEmailVerificationWithFirestore(
  user: FirebaseUser,
  knownVerifiedInDb?: boolean
): Promise<void> {
  const verified = Boolean(user.emailVerified);
  if (knownVerifiedInDb !== undefined && knownVerifiedInDb === verified) {
    return;
  }
  const tokenRes = await user.getIdTokenResult().catch(() => null);
  if (Boolean(tokenRes?.claims?.email_verified) !== verified) {
    await user.getIdToken(true).catch(() => undefined);
  }
  await updateDoc(doc(db, 'users', user.uid, 'private', 'info'), {
    emailVerified: verified,
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);
}

export async function reloadVerificationStatus(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user) return false;
  await reload(user);
  const refreshed = auth.currentUser;
  if (!refreshed) return false;
  if (refreshed.emailVerified) {
    await syncEmailVerificationWithFirestore(refreshed);
  }
  return Boolean(refreshed.emailVerified);
}

export async function requestPasswordReset(emailInput: string): Promise<void> {
  const cleanEmail = (emailInput || '').trim().toLowerCase();
  if (!isValidEmailFormat(cleanEmail)) {
    throw Object.assign(new Error('Invalid email'), { code: 'auth/invalid-email' });
  }
  await sendPasswordResetEmail(auth, cleanEmail);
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
      if (auth.currentUser?.uid === userId) {
        const verified = Boolean(auth.currentUser.emailVerified);
        const tokenRes = await auth.currentUser.getIdTokenResult().catch(() => null);
        if (Boolean(tokenRes?.claims?.email_verified) !== verified) {
          await auth.currentUser.getIdToken(true).catch(() => undefined);
        }
        privPatch.emailVerified = verified;
      }
      await updateDoc(doc(db, 'users', userId, 'private', 'info'), privPatch);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${userPath} / ${privPath}`);
  }
}

/**
 * Completes onboarding for a first-time Google user strictly as a Customer atomically.
 * Checks if profile already exists to prevent duplicate profile creation.
 */
export async function completeCustomerRegistration(
  firebaseUser: FirebaseUser,
  input: { fullName: string; username?: string; phone?: string }
): Promise<UserProfile> {
  const existing = await fetchUserProfile(firebaseUser.uid);
  if (existing) return existing;

  const fullName = (input.fullName || firebaseUser.displayName || 'Customer')
    .trim()
    .slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
  const phone = (input.phone || '').trim().slice(0, SCHEMA_LIMITS.MAX_PHONE_LEN);
  const cleanEmail = (firebaseUser.email || '').trim().toLowerCase().slice(0, SCHEMA_LIMITS.MAX_EMAIL_LEN);

  let cleanUsername = '';
  if (input.username && input.username.trim()) {
    cleanUsername = normalizeUsername(input.username);
    if (!isValidUsernameFormat(cleanUsername)) {
      throw Object.assign(new Error('invalidUsernameFormat'), { code: 'invalidUsernameFormat' });
    }
    const available = await isUsernameAvailable(cleanUsername);
    if (!available) {
      throw Object.assign(new Error('usernameTaken'), { code: 'usernameTaken' });
    }
  }

  const userProfile: Record<string, unknown> = {
    uid: firebaseUser.uid,
    role: 'customer',
    fullName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanUsername) {
    userProfile.username = cleanUsername;
  }
  if (firebaseUser.photoURL) {
    userProfile.photoURL = firebaseUser.photoURL.slice(0, 500);
  }

  const privateInfo: Record<string, unknown> = {
    email: cleanEmail,
    phone,
    emailVerified: Boolean(firebaseUser.emailVerified),
    notificationsEnabled: true,
    soundEnabled: true,
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    if (cleanUsername && cleanEmail) {
      batch.set(doc(db, 'usernames', cleanUsername), {
        username: cleanUsername,
        email: cleanEmail,
        uid: firebaseUser.uid,
        createdAt: serverTimestamp(),
      });
    }
    batch.set(doc(db, 'users', firebaseUser.uid), userProfile);
    batch.set(doc(db, 'users', firebaseUser.uid, 'private', 'info'), privateInfo);
    await batch.commit();
    return {
      uid: firebaseUser.uid,
      role: 'customer',
      username: cleanUsername || undefined,
      fullName,
      photoURL: firebaseUser.photoURL || undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${firebaseUser.uid}`);
  }
}

/**
 * Completes Business (Administrator) account setup atomically for a brand-new company.
 * Enforces unique @companyUsername and optional login username, and creates the initial
 * owner membership record alongside the business document (blocking existing/default hijacks).
 */
export async function completeBusinessRegistration(
  firebaseUser: FirebaseUser,
  input: {
    fullName: string;
    username?: string;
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
  const cleanEmail = (firebaseUser.email || '').trim().toLowerCase().slice(0, SCHEMA_LIMITS.MAX_EMAIL_LEN);

  if (!fullName || !businessName) return { error: 'missingFields' };
  if (!isValidCompanyUsernameFormat(code)) return { error: 'invalidCompanyUsername' };

  let cleanUsername = '';
  if (input.username && input.username.trim()) {
    cleanUsername = normalizeUsername(input.username);
    if (!isValidUsernameFormat(cleanUsername)) {
      return { error: 'invalidUsernameFormat' };
    }
    const unameFree = await isUsernameAvailable(cleanUsername);
    if (!unameFree) {
      return { error: 'usernameTaken' };
    }
  }

  const available = await isCompanyUsernameAvailable(code);
  if (!available) return { error: 'companyUsernameTaken' };

  const businessId = uid('biz');

  try {
    const batch = writeBatch(db);

    if (cleanUsername && cleanEmail) {
      batch.set(doc(db, 'usernames', cleanUsername), {
        username: cleanUsername,
        email: cleanEmail,
        uid: firebaseUser.uid,
        createdAt: serverTimestamp(),
      });
    }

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
    if (cleanUsername) {
      userDoc.username = cleanUsername;
    }
    if (firebaseUser.photoURL) {
      userDoc.photoURL = firebaseUser.photoURL.slice(0, 500);
    }
    batch.set(doc(db, 'users', firebaseUser.uid), userDoc);

    batch.set(doc(db, 'users', firebaseUser.uid, 'private', 'info'), {
      email: cleanEmail,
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
        username: cleanUsername || undefined,
        fullName,
        businessId,
        photoURL: firebaseUser.photoURL || undefined,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `businesses/${businessId}`);
  }
}
