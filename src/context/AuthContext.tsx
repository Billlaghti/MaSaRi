import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth, testConnection } from '../firebase/config';
import {
  fetchUserPrivateInfo,
  fetchUserProfile,
  registerBusinessWithEmailPassword,
  registerWithEmailPassword,
  reloadVerificationStatus,
  requestPasswordReset,
  sendVerificationEmailToCurrentUser,
  signInWithCredentials as signInWithCredentialsService,
  signInWithGooglePopup,
  signOutUser,
} from '../services/authService';
import { getBusiness } from '../services/businessService';
import { cleanupUserPushToken, subscribeForegroundPush } from '../services/messagingService';
import type { Business, BusinessMode, UserPrivateInfo, UserProfile } from '../types/models';
import { useToast } from '../components/ui/ToastProvider';
import { playChime } from '../utils/sound';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  business: Business | null;
  loading: boolean;
  needsOnboarding: boolean;
  emailVerified: boolean;
  profileLoadError: string | null;
  signInWithCredentials: (
    identifier: string,
    password: string
  ) => Promise<{ user: FirebaseUser; profile: UserProfile | null }>;
  signInWithGoogle: () => Promise<{ user: FirebaseUser; profile: UserProfile | null }>;
  registerCustomerWithEmail: (input: {
    username: string;
    email: string;
    password: string;
    confirmPassword: string;
    fullName?: string;
    phone?: string;
  }) => Promise<{ user: FirebaseUser; profile: UserProfile }>;
  registerBusinessWithEmail: (input: {
    username: string;
    email: string;
    password: string;
    confirmPassword: string;
    fullName: string;
    businessName: string;
    companyUsername: string;
    businessMode: BusinessMode;
  }) => Promise<{ user: FirebaseUser; profile: UserProfile }>;
  sendVerificationEmail: () => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  sendPasswordReset: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<UserProfile | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { toast } = useToast();
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [loading, setLoading] = useState(true);
  const [emailVerified, setEmailVerified] = useState(false);
  const [profileLoadError, setProfileLoadError] = useState<string | null>(null);
  const authBusyRef = useRef(false);

  const loadUserRecords = useCallback(async (user: FirebaseUser): Promise<UserProfile | null> => {
    setProfileLoadError(null);
    const [prof, priv] = await Promise.all([
      fetchUserProfile(user.uid),
      fetchUserPrivateInfo(user.uid).catch(() => null),
    ]);
    setProfile(prof);
    setPrivateInfo(priv);
    setEmailVerified(Boolean(user.emailVerified));
    if (prof?.role === 'admin' && prof.businessId) {
      const biz = await getBusiness(prof.businessId);
      setBusiness(biz);
    } else {
      setBusiness(null);
    }
    return prof;
  }, []);

  useEffect(() => {
    testConnection().catch(() => undefined);

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setEmailVerified(Boolean(user?.emailVerified));

      if (!user) {
        setProfile(null);
        setPrivateInfo(null);
        setBusiness(null);
        setProfileLoadError(null);
        setLoading(false);
        return;
      }

      if (authBusyRef.current) {
        return;
      }

      setLoading(true);
      try {
        await loadUserRecords(user);
      } catch (err) {
        setProfile(null);
        setPrivateInfo(null);
        setBusiness(null);
        setProfileLoadError(err instanceof Error ? err.message : 'Unable to load profile');
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [loadUserRecords]);

  useEffect(() => {
    if (!firebaseUser) return;
    let unsubPush: (() => void) | undefined;
    subscribeForegroundPush((payload) => {
      const text = payload.body ? `${payload.title}: ${payload.body}` : payload.title;
      toast(text, 'info', 5000);
      playChime();
    })
      .then((unsub) => {
        unsubPush = unsub;
      })
      .catch(() => undefined);

    return () => {
      if (unsubPush) unsubPush();
    };
  }, [firebaseUser, toast]);

  const signInWithCredentials = useCallback(
    async (identifier: string, password: string) => {
      authBusyRef.current = true;
      setLoading(true);
      try {
        const user = await signInWithCredentialsService(identifier, password);
        setFirebaseUser(user);
        setEmailVerified(Boolean(user.emailVerified));
        const prof = await loadUserRecords(user);
        return { user, profile: prof };
      } finally {
        authBusyRef.current = false;
        setLoading(false);
      }
    },
    [loadUserRecords]
  );

  const signInWithGoogle = useCallback(async () => {
    authBusyRef.current = true;
    try {
      const user = await signInWithGooglePopup();
      setFirebaseUser(user);
      setEmailVerified(Boolean(user.emailVerified));
      const prof = await loadUserRecords(user);
      return { user, profile: prof };
    } finally {
      authBusyRef.current = false;
      setLoading(false);
    }
  }, [loadUserRecords]);

  const registerCustomerWithEmail = useCallback(
    async (input: {
      username: string;
      email: string;
      password: string;
      confirmPassword: string;
      fullName?: string;
      phone?: string;
    }) => {
      authBusyRef.current = true;
      setLoading(true);
      try {
        const res = await registerWithEmailPassword(input);
        setFirebaseUser(res.user);
        setEmailVerified(Boolean(res.user.emailVerified));
        const prof = await loadUserRecords(res.user);
        return { user: res.user, profile: prof || res.profile };
      } finally {
        authBusyRef.current = false;
        setLoading(false);
      }
    },
    [loadUserRecords]
  );

  const registerBusinessWithEmail = useCallback(
    async (input: {
      username: string;
      email: string;
      password: string;
      confirmPassword: string;
      fullName: string;
      businessName: string;
      companyUsername: string;
      businessMode: BusinessMode;
    }) => {
      authBusyRef.current = true;
      setLoading(true);
      try {
        const res = await registerBusinessWithEmailPassword(input);
        setFirebaseUser(res.user);
        setEmailVerified(Boolean(res.user.emailVerified));
        const prof = await loadUserRecords(res.user);
        return { user: res.user, profile: prof || res.profile };
      } finally {
        authBusyRef.current = false;
        setLoading(false);
      }
    },
    [loadUserRecords]
  );

  const sendVerificationEmail = useCallback(async () => {
    await sendVerificationEmailToCurrentUser();
  }, []);

  const refreshVerificationStatus = useCallback(async () => {
    const verified = await reloadVerificationStatus();
    setEmailVerified(verified);
    const current = auth.currentUser;
    if (current) {
      setFirebaseUser(current);
      await loadUserRecords(current).catch(() => undefined);
    }
    return verified;
  }, [loadUserRecords]);

  const sendPasswordReset = useCallback(async (email: string) => {
    await requestPasswordReset(email);
  }, []);

  const refreshProfile = useCallback(async (): Promise<UserProfile | null> => {
    const current = auth.currentUser;
    if (!current) return null;
    setEmailVerified(Boolean(current.emailVerified));
    return loadUserRecords(current);
  }, [loadUserRecords]);

  const signOut = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (uid) {
      await cleanupUserPushToken(uid);
    }
    await signOutUser();
    setFirebaseUser(null);
    setProfile(null);
    setPrivateInfo(null);
    setBusiness(null);
    setEmailVerified(false);
    setProfileLoadError(null);
  }, []);

  const needsOnboarding = Boolean(firebaseUser && !profile && !loading && !profileLoadError);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        privateInfo,
        business,
        loading,
        needsOnboarding,
        emailVerified,
        profileLoadError,
        signInWithCredentials,
        signInWithGoogle,
        registerCustomerWithEmail,
        registerBusinessWithEmail,
        sendVerificationEmail,
        refreshVerificationStatus,
        sendPasswordReset,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
