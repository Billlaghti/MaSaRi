import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase/config';
import type { NotificationRecord, NotificationType, UserTicketRef } from '../types/models';
import { DICT, type Lang } from '../i18n/translations';

export function deterministicNotificationId(ticketId: string, type: NotificationType): string {
  return `${ticketId}_${type}`;
}

export async function createOrDedupeNotification(params: {
  businessId: string;
  ticketId: string;
  customerId?: string;
  type: NotificationType;
  position?: number;
  window?: string;
  queueName?: string;
  ticketNumber?: string;
  allowRecallUpdate?: boolean;
}): Promise<void> {
  const notifId = deterministicNotificationId(params.ticketId, params.type);
  const path = `businesses/${params.businessId}/notifications/${notifId}`;
  const ref = doc(db, 'businesses', params.businessId, 'notifications', notifId);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      if (params.type === 'recalled' && params.allowRecallUpdate) {
        await updateDoc(ref, {
          timestamp: Date.now(),
          read: false,
          updatedAt: serverTimestamp(),
        });
      }
      return; // Deduplicated: already notified for this event
    }

    const payload: Record<string, unknown> = {
      businessId: params.businessId,
      ticketId: params.ticketId,
      type: params.type,
      read: false,
      pushSent: false,
      timestamp: Date.now(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.customerId) payload.customerId = params.customerId;
    if (typeof params.position === 'number') payload.position = params.position;
    if (params.window) payload.window = params.window.trim().slice(0, 20);
    if (params.queueName) payload.queueName = params.queueName.trim().slice(0, 100);
    if (params.ticketNumber) payload.ticketNumber = params.ticketNumber.trim().slice(0, 12);

    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeTicketNotifications(
  businessId: string,
  ticketId: string,
  cb: (notifications: NotificationRecord[]) => void,
  customerId?: string,
  onError?: (error: unknown) => void
): Unsubscribe {
  const path = `businesses/${businessId}/notifications`;
  const q = customerId
    ? query(collection(db, 'businesses', businessId, 'notifications'), where('customerId', '==', customerId))
    : query(collection(db, 'businesses', businessId, 'notifications'), where('ticketId', '==', ticketId));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationRecord, 'id'>) }))
        .filter((n) => n.ticketId === ticketId)
        .sort((a, b) => b.timestamp - a.timestamp);
      cb(rows);
    },
    (error) => {
      console.warn(`Firestore notification listener warning at ${path}:`, error);
      onError?.(error);
    }
  );
}

export async function listTicketNotifications(
  businessId: string,
  ticketId: string,
  customerId?: string
): Promise<NotificationRecord[]> {
  const path = `businesses/${businessId}/notifications`;
  try {
    const q = customerId
      ? query(collection(db, 'businesses', businessId, 'notifications'), where('customerId', '==', customerId))
      : query(collection(db, 'businesses', businessId, 'notifications'), where('ticketId', '==', ticketId));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationRecord, 'id'>) }))
      .filter((n) => n.ticketId === ticketId)
      .sort((a, b) => b.timestamp - a.timestamp);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listCustomerNotifications(
  customerId: string,
  ticketRefs: UserTicketRef[]
): Promise<NotificationRecord[]> {
  const businessIds = Array.from(new Set(ticketRefs.map((r) => r.businessId)));
  const all: NotificationRecord[] = [];
  for (const businessId of businessIds) {
    const path = `businesses/${businessId}/notifications`;
    try {
      const q = query(
        collection(db, 'businesses', businessId, 'notifications'),
        where('customerId', '==', customerId)
      );
      const snap = await getDocs(q);
      snap.docs.forEach((d) => {
        all.push({ id: d.id, ...(d.data() as Omit<NotificationRecord, 'id'>) });
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }
  return all.sort((a, b) => b.timestamp - a.timestamp);
}

export async function markNotificationRead(businessId: string, notificationId: string): Promise<void> {
  const path = `businesses/${businessId}/notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'notifications', notificationId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markAllNotificationsRead(notifications: NotificationRecord[]): Promise<void> {
  const unread = notifications.filter((n) => !n.read);
  if (!unread.length) return;
  try {
    const batch = writeBatch(db);
    for (const n of unread) {
      batch.update(doc(db, 'businesses', n.businessId, 'notifications', n.id), {
        read: true,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'notifications/markAllRead');
  }
}

export function describeNotification(
  n: NotificationRecord,
  lang: Lang
): { title: string; message: string } {
  const dict = DICT[lang] || DICT.en;
  const key = `notif_${n.type}`;
  let message = dict[key] || DICT.en[key] || n.type;
  if (typeof n.position === 'number') {
    message = message.replace('{position}', String(n.position));
  }
  if (n.window) {
    const windowWord = dict.window || 'Window';
    message = `${message} (${windowWord} ${n.window})`;
  }
  return {
    title: dict.appName || 'MaSaRi',
    message,
  };
}
