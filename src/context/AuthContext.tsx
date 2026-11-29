import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth, testConnection } from '../firebase/config';
import {
  fetchUserPrivateInfo,
  fetchUserProfile,
  signInWithGooglePopup,
  signOutUser,
} from '../services/authService';
import { getBusiness } from '../services/businessService';
import { cleanupUserPushToken, subscribeForegroundPush } from '../services/messagingService';
import type { Business, UserPrivateInfo, UserProfile } from '../types/models';
import { useToast } from '../components/ui/ToastProvider';
import { playChime } from '../utils/sound';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  business: Business | null;
  loading: boolean;
  needsOnboarding: boolean;
  signInWithGoogle: () => Promise<{ user: FirebaseUser; profile: UserProfile | null }>;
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

  const loadUserRecords = useCallback(async (user: FirebaseUser): Promise<UserProfile | null> => {
    const [prof, priv] = await Promise.all([
      fetchUserProfile(user.uid),
      fetchUserPrivateInfo(user.uid).catch(() => null),
    ]);
    setProfile(prof);
    setPrivateInfo(priv);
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
      if (!user) {
        setProfile(null);
        setPrivateInfo(null);
        setBusiness(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        await loadUserRecords(user);
      } catch {
        setProfile(null);
        setPrivateInfo(null);
        setBusiness(null);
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

  const signInWithGoogle = useCallback(async () => {
    const user = await signInWithGooglePopup();
    setFirebaseUser(user);
    const prof = await loadUserRecords(user);
    return { user, profile: prof };
  }, [loadUserRecords]);

  const refreshProfile = useCallback(async (): Promise<UserProfile | null> => {
    const current = auth.currentUser;
    if (!current) return null;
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
  }, []);

  const needsOnboarding = Boolean(firebaseUser && !profile && !loading);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        privateInfo,
        business,
        loading,
        needsOnboarding,
        signInWithGoogle,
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
