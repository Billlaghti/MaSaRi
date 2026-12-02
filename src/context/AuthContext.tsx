import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { onAuthStateChanged, reload, type User as FirebaseUser } from 'firebase/auth';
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
  syncEmailVerificationWithFirestore,
} from '../services/authService';
import { getBusiness } from '../services/businessService';
import {
  cleanupUserPushToken,
  showBrowserNotification,
  subscribeForegroundPush,
} from '../services/messagingService';
import {
  describeNotification,
  extractNewlyArrivedNotifications,
  getNotificationToastType,
  markNotificationAlerted,
  notificationVersionKey,
  subscribeCustomerNotifications,
  wasNotificationRecentlyAlerted,
} from '../services/notificationService';
import { subscribeBusinessTickets, subscribeCustomerTicketRefs } from '../services/queueService';
import type {
  Business,
  BusinessMode,
  NotificationRecord,
  UserPrivateInfo,
  UserProfile,
  UserTicketRef,
} from '../types/models';
import { useI18n } from './I18nContext';
import { useToast } from '../components/ui/ToastProvider';
import { playChime } from '../utils/sound';
import { clearTicketSession } from '../utils/ticketSession';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  business: Business | null;
  customerNotifications: NotificationRecord[];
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
  const { lang, t } = useI18n();
  const { toast } = useToast();
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [customerTicketRefs, setCustomerTicketRefs] = useState<UserTicketRef[]>([]);
  const [customerNotifications, setCustomerNotifications] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [emailVerified, setEmailVerified] = useState(false);
  const [profileLoadError, setProfileLoadError] = useState<string | null>(null);
  const authBusyRef = useRef(false);

  // Refs to read latest language & notification preferences inside long-lived snapshot callbacks
  const langRef = useRef(lang);
  langRef.current = lang;
  const tRef = useRef(t);
  tRef.current = t;
  const customerAlertsEnabledRef = useRef(true);
  customerAlertsEnabledRef.current = privateInfo?.notificationsEnabled !== false;
  const customerSoundEnabledRef = useRef(true);
  customerSoundEnabledRef.current = privateInfo?.soundEnabled !== false;
  const businessRef = useRef<Business | null>(null);
  businessRef.current = business;

  const seenNotifVersionsRef = useRef<Map<string, number>>(new Map());
  const notifInitializedRef = useRef(false);
  const notifSessionStartRef = useRef(Date.now());
  const authSeqRef = useRef(0);

  const loadUserRecords = useCallback(
    async (
      user: FirebaseUser,
      options?: { refreshUnverified?: boolean }
    ): Promise<UserProfile | null> => {
      const reqSeq = ++authSeqRef.current;
      setProfileLoadError(null);
      if (options?.refreshUnverified && !user.emailVerified) {
        await reload(user).catch(() => undefined);
      }
      const activeUser =
        auth.currentUser && auth.currentUser.uid === user.uid ? auth.currentUser : user;
      if (reqSeq !== authSeqRef.current) return null;

      const [prof, priv] = await Promise.all([
        fetchUserProfile(activeUser.uid),
        fetchUserPrivateInfo(activeUser.uid).catch(() => null),
      ]);
      if (reqSeq !== authSeqRef.current) return null;

      const verified = Boolean(activeUser.emailVerified);
      let resolvedPriv = priv;
      if (priv && Boolean(priv.emailVerified) !== verified) {
        await syncEmailVerificationWithFirestore(activeUser, priv.emailVerified);
        if (reqSeq !== authSeqRef.current) return null;
        resolvedPriv = { ...priv, emailVerified: verified };
      }

      setFirebaseUser(activeUser);
      setProfile(prof);
      setPrivateInfo(resolvedPriv);
      setEmailVerified(verified);
      if (prof?.role === 'admin' && prof.businessId) {
        const biz = await getBusiness(prof.businessId);
        if (reqSeq !== authSeqRef.current) return prof;
        setBusiness(biz);
      } else {
        setBusiness(null);
      }
      return prof;
    },
    []
  );

  useEffect(() => {
    testConnection().catch(() => undefined);

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setEmailVerified(Boolean(user?.emailVerified));

      if (!user) {
        authSeqRef.current += 1;
        setProfile(null);
        setPrivateInfo(null);
        setBusiness(null);
        setCustomerTicketRefs([]);
        setCustomerNotifications([]);
        seenNotifVersionsRef.current = new Map();
        notifInitializedRef.current = false;
        setProfileLoadError(null);
        setLoading(false);
        return;
      }

      if (authBusyRef.current) {
        return;
      }

      const seqAtStart = authSeqRef.current;
      setLoading(true);
      try {
        await loadUserRecords(user, { refreshUnverified: !user.emailVerified });
      } catch (err) {
        if (seqAtStart === authSeqRef.current - 1 || auth.currentUser?.uid === user.uid) {
          setProfile(null);
          setPrivateInfo(null);
          setBusiness(null);
          setProfileLoadError(err instanceof Error ? err.message : 'Unable to load profile');
        }
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [loadUserRecords]);

  // Foreground FCM push listener (deduplicated with Firestore real-time alerts)
  useEffect(() => {
    if (!firebaseUser) return;
    let unsubPush: (() => void) | undefined;
    subscribeForegroundPush((payload) => {
      const dedupeKey =
        payload.businessId && payload.notificationId
          ? `${payload.businessId}_${payload.notificationId}`
          : '';
      if (dedupeKey && wasNotificationRecentlyAlerted(dedupeKey)) {
        return;
      }
      if (dedupeKey) markNotificationAlerted(dedupeKey);
      if (profile?.role === 'customer' && !customerAlertsEnabledRef.current) return;

      const text = payload.body ? `${payload.title}: ${payload.body}` : payload.title;
      toast(text, 'info', 5000);
      if (
        (profile?.role === 'customer' && customerSoundEnabledRef.current) ||
        (profile?.role === 'admin' && businessRef.current?.soundEnabled !== false)
      ) {
        playChime();
      }
    })
      .then((unsub) => {
        unsubPush = unsub;
      })
      .catch(() => undefined);

    return () => {
      if (unsubPush) unsubPush();
    };
  }, [firebaseUser, profile?.role, toast]);

  // Global real-time subscription for Customer ticket references
  useEffect(() => {
    if (!firebaseUser || profile?.role !== 'customer') {
      setCustomerTicketRefs([]);
      setCustomerNotifications([]);
      seenNotifVersionsRef.current = new Map();
      notifInitializedRef.current = false;
      return;
    }

    seenNotifVersionsRef.current = new Map();
    notifInitializedRef.current = false;
    notifSessionStartRef.current = Date.now();

    return subscribeCustomerTicketRefs(firebaseUser.uid, (refs) => {
      setCustomerTicketRefs(refs);
    });
  }, [firebaseUser, profile?.role]);

  // Global real-time Firestore notification listener across all businesses the customer booked with
  useEffect(() => {
    if (!firebaseUser || profile?.role !== 'customer') return;

    return subscribeCustomerNotifications(firebaseUser.uid, customerTicketRefs, (list) => {
      setCustomerNotifications(list);

      const { fresh, nextVersions } = extractNewlyArrivedNotifications(
        seenNotifVersionsRef.current,
        list,
        {
          initialized: notifInitializedRef.current,
          minFreshTimestamp: notifSessionStartRef.current - 5000,
        }
      );
      seenNotifVersionsRef.current = nextVersions;
      if (!notifInitializedRef.current) {
        notifInitializedRef.current = true;
        return;
      }

      if (!fresh.length || !customerAlertsEnabledRef.current) return;

      for (const n of fresh) {
        const key = `${notificationVersionKey(n)}_${n.timestamp}`;
        const eventDedupeKey = notificationVersionKey(n);
        markNotificationAlerted(eventDedupeKey);

        const described = describeNotification(n, langRef.current);
        const alreadyToastedCreation =
          n.type === 'created' && wasNotificationRecentlyAlerted(`ticket_created_${n.ticketId}`);

        if (!alreadyToastedCreation) {
          toast(
            n.ticketNumber ? `${n.ticketNumber} · ${described.message}` : described.message,
            getNotificationToastType(n.type),
            4800
          );
          if (customerSoundEnabledRef.current) {
            playChime();
          }
        }

        const bannerTitle = n.ticketNumber ? `${described.title} · ${n.ticketNumber}` : described.title;
        const targetUrl = `/ticket-status?ticket=${encodeURIComponent(n.ticketId)}&biz=${encodeURIComponent(
          n.businessId
        )}${n.ticketNumber ? `&code=${encodeURIComponent(n.ticketNumber)}` : ''}`;

        showBrowserNotification({
          title: bannerTitle,
          body: described.message,
          tag: key,
          url: targetUrl,
        }).catch(() => undefined);
      }
    });
  }, [firebaseUser, profile?.role, customerTicketRefs, toast]);

  // Global lightweight real-time alert for Admin when a new online ticket joins their business queue
  useEffect(() => {
    if (!firebaseUser || profile?.role !== 'admin' || !business?.id) return;

    let initialized = false;
    const knownIds = new Set<string>();
    const baselineTs = Date.now();

    return subscribeBusinessTickets(business.id, (tickets) => {
      if (!initialized) {
        tickets.forEach((tk) => knownIds.add(tk.id));
        initialized = true;
        return;
      }

      const newlyJoinedOnline = tickets.filter(
        (tk) =>
          !knownIds.has(tk.id) &&
          tk.source === 'online' &&
          tk.status === 'waiting' &&
          tk.joinedAt >= baselineTs - 5000
      );
      tickets.forEach((tk) => knownIds.add(tk.id));

      if (!newlyJoinedOnline.length) return;
      const biz = businessRef.current;
      if (biz?.notificationsEnabled === false) return;

      for (const tk of newlyJoinedOnline) {
        const msg = `${tRef.current('newOnlineTicket')}: ${tk.number}`;
        toast(msg, 'info', 4000);
        if (biz?.soundEnabled !== false) {
          playChime();
        }
        showBrowserNotification({
          title: tRef.current('appName'),
          body: msg,
          tag: `admin_online_tk_${tk.id}`,
          url: '/live-queue',
        }).catch(() => undefined);
      }
    });
  }, [firebaseUser, profile?.role, business?.id, toast]);

  const signInWithCredentials = useCallback(
    async (identifier: string, password: string) => {
      authBusyRef.current = true;
      setLoading(true);
      try {
        const user = await signInWithCredentialsService(identifier, password);
        setFirebaseUser(user);
        setEmailVerified(Boolean(user.emailVerified));
        try {
          const prof = await loadUserRecords(user);
          return { user, profile: prof };
        } catch (err) {
          setProfileLoadError(err instanceof Error ? err.message : 'Unable to load profile');
          throw err;
        }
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
      try {
        const prof = await loadUserRecords(user);
        return { user, profile: prof };
      } catch (err) {
        setProfileLoadError(err instanceof Error ? err.message : 'Unable to load profile');
        throw err;
      }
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
    authSeqRef.current += 1;
    const uid = auth.currentUser?.uid;
    if (uid) {
      await cleanupUserPushToken(uid);
    }
    await signOutUser();
    clearTicketSession();
    setFirebaseUser(null);
    setProfile(null);
    setPrivateInfo(null);
    setBusiness(null);
    setCustomerTicketRefs([]);
    setCustomerNotifications([]);
    seenNotifVersionsRef.current = new Map();
    notifInitializedRef.current = false;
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
        customerNotifications,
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
