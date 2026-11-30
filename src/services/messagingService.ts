import { getToken, onMessage, deleteToken } from 'firebase/messaging';
import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, getMessagingIfSupported, handleFirestoreError, OperationType } from '../firebase/config';

const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY || '';
const shownBrowserTags = new Set<string>();

function tokenDocId(token: string): string {
  // Deterministic safe document ID derived from FCM token
  let hash = 0;
  for (let i = 0; i < token.length; i++) {
    hash = (hash * 31 + token.charCodeAt(i)) >>> 0;
  }
  return `fcm_${hash.toString(36)}_${token.slice(-12).replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

export type PushEnableStatus =
  | { status: 'enabled'; token: string }
  | { status: 'browser_enabled_no_vapid' }
  | { status: 'browser_enabled_fcm_unavailable' }
  | { status: 'denied' }
  | { status: 'unsupported' };

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function ensureServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing) return existing;
    return await navigator.serviceWorker.register('/firebase-messaging-sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export async function showBrowserNotification(params: {
  title: string;
  body: string;
  tag: string;
  url?: string;
}): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  if (shownBrowserTags.has(params.tag)) return false;
  shownBrowserTags.add(params.tag);
  if (shownBrowserTags.size > 200) {
    const first = shownBrowserTags.values().next().value;
    if (first) shownBrowserTags.delete(first);
  }

  const targetUrl = params.url || '/customer-dashboard';
  const registration = await ensureServiceWorkerRegistration();
  if (registration && typeof registration.showNotification === 'function') {
    try {
      const options: NotificationOptions & { renotify?: boolean } = {
        body: params.body,
        tag: params.tag,
        renotify: true,
        data: { url: targetUrl },
      };
      await registration.showNotification(params.title, options);
      return true;
    } catch {
      // Fall through to window Notification constructor when available
    }
  }

  try {
    const notif = new Notification(params.title, {
      body: params.body,
      tag: params.tag,
    });
    notif.onclick = () => {
      window.focus();
      if (targetUrl && window.location.pathname + window.location.search !== targetUrl) {
        window.location.assign(targetUrl);
      }
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}

export async function registerWebPushToken(userId: string): Promise<PushEnableStatus> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { status: 'unsupported' };
  }

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();

  if (permission !== 'granted') {
    return { status: 'denied' };
  }

  const registration = await ensureServiceWorkerRegistration();

  if (!VAPID_KEY) {
    return { status: 'browser_enabled_no_vapid' };
  }

  const messaging = await getMessagingIfSupported();
  if (!messaging || !registration) {
    return { status: 'browser_enabled_fcm_unavailable' };
  }

  let token = '';
  try {
    token = await getToken(messaging, {
      vapidKey: VAPID_KEY,
      serviceWorkerRegistration: registration,
    });
  } catch {
    return { status: 'browser_enabled_fcm_unavailable' };
  }

  if (!token) return { status: 'browser_enabled_fcm_unavailable' };

  const docId = tokenDocId(token);
  const path = `users/${userId}/fcmTokens/${docId}`;
  try {
    await setDoc(doc(db, 'users', userId, 'fcmTokens', docId), {
      token,
      platform: 'web',
      userAgent: navigator.userAgent.slice(0, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  return { status: 'enabled', token };
}

export async function cleanupUserPushToken(userId: string): Promise<void> {
  try {
    const messaging = await getMessagingIfSupported();
    if (messaging) {
      await deleteToken(messaging).catch(() => undefined);
    }
    const snap = await getDocs(collection(db, 'users', userId, 'fcmTokens'));
    await Promise.all(
      snap.docs.map((d) => deleteDoc(doc(db, 'users', userId, 'fcmTokens', d.id)).catch(() => undefined))
    );
  } catch {
    // Non-fatal cleanup
  }
}

export async function subscribeForegroundPush(
  onPayload: (payload: {
    notificationId?: string;
    title: string;
    body: string;
    ticketId?: string;
    businessId?: string;
    url?: string;
  }) => void
): Promise<() => void> {
  const messaging = await getMessagingIfSupported();
  if (!messaging) return () => undefined;

  return onMessage(messaging, (payload) => {
    const data = payload.data || {};
    onPayload({
      notificationId: data.notificationId,
      title: payload.notification?.title || data.title || 'MaSaRi',
      body: payload.notification?.body || data.body || '',
      ticketId: data.ticketId,
      businessId: data.businessId,
      url: data.url,
    });
  });
}
