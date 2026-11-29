import { getToken, onMessage, deleteToken } from 'firebase/messaging';
import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, getMessagingIfSupported, handleFirestoreError, OperationType } from '../firebase/config';

const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY || '';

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
  | { status: 'missing_vapid' }
  | { status: 'denied' }
  | { status: 'unsupported' };

export async function registerWebPushToken(userId: string): Promise<PushEnableStatus> {
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
    return { status: 'unsupported' };
  }

  const messaging = await getMessagingIfSupported();
  if (!messaging) return { status: 'unsupported' };

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();

  if (permission !== 'granted') {
    return { status: 'denied' };
  }

  if (!VAPID_KEY) {
    return { status: 'missing_vapid' };
  }

  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
    scope: '/',
  });

  const token = await getToken(messaging, {
    vapidKey: VAPID_KEY,
    serviceWorkerRegistration: registration,
  });

  if (!token) return { status: 'unsupported' };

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
  onPayload: (payload: { title: string; body: string; ticketId?: string; businessId?: string }) => void
): Promise<() => void> {
  const messaging = await getMessagingIfSupported();
  if (!messaging) return () => undefined;

  return onMessage(messaging, (payload) => {
    const data = payload.data || {};
    onPayload({
      title: payload.notification?.title || data.title || 'MaSaRi',
      body: payload.notification?.body || data.body || '',
      ticketId: data.ticketId,
      businessId: data.businessId,
    });
  });
}
