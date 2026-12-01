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

const recentAlertKeys = new Map<string, number>();

export function deterministicNotificationId(ticketId: string, type: NotificationType): string {
  return `${ticketId}_${type}`;
}

export function notificationVersionKey(n: Pick<NotificationRecord, 'businessId' | 'id'>): string {
  return `${n.businessId}_${n.id}`;
}

export function markNotificationAlerted(key: string): void {
  const now = Date.now();
  recentAlertKeys.set(key, now);
  if (recentAlertKeys.size > 200) {
    for (const [k, ts] of recentAlertKeys) {
      if (now - ts > 60_000) recentAlertKeys.delete(k);
    }
  }
}

export function wasNotificationRecentlyAlerted(key: string, windowMs = 15_000): boolean {
  const ts = recentAlertKeys.get(key);
  if (!ts) return false;
  if (Date.now() - ts > windowMs) {
    recentAlertKeys.delete(key);
    return false;
  }
  return true;
}

export function extractNewlyArrivedNotifications(
  prevVersions: Map<string, number>,
  incoming: NotificationRecord[],
  options: { initialized: boolean; minFreshTimestamp?: number }
): { fresh: NotificationRecord[]; nextVersions: Map<string, number> } {
  const nextVersions = new Map(prevVersions);
  const fresh: NotificationRecord[] = [];
  const minTs = options.minFreshTimestamp ?? 0;

  for (const n of incoming) {
    const key = notificationVersionKey(n);
    const prevTs = prevVersions.get(key);
    nextVersions.set(key, n.timestamp);

    if (!options.initialized || n.read) continue;

    if (prevTs === undefined) {
      if (n.timestamp >= minTs) {
        fresh.push(n);
      }
    } else if (n.timestamp > prevTs) {
      fresh.push(n);
    }
  }

  // Return chronological order (oldest new alert first) for natural toast sequencing
  fresh.sort((a, b) => a.timestamp - b.timestamp);
  return { fresh, nextVersions };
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
  allowRepeat?: boolean;
  retriggerIfOlderThan?: number;
}): Promise<void> {
  const notifId = deterministicNotificationId(params.ticketId, params.type);
  const path = `businesses/${params.businessId}/notifications/${notifId}`;
  const ref = doc(db, 'businesses', params.businessId, 'notifications', notifId);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const existingData = existing.data() as Partial<NotificationRecord>;
      const existingTs = typeof existingData.timestamp === 'number' ? existingData.timestamp : 0;
      const shouldRetrigger =
        (params.type === 'recalled' && Boolean(params.allowRecallUpdate)) ||
        Boolean(params.allowRepeat) ||
        (typeof params.retriggerIfOlderThan === 'number' && existingTs < params.retriggerIfOlderThan);

      if (shouldRetrigger) {
        const updatePayload: Record<string, unknown> = {
          timestamp: Date.now(),
          read: false,
          pushSent: false,
          updatedAt: serverTimestamp(),
        };
        if (typeof params.position === 'number') updatePayload.position = params.position;
        if (typeof params.window === 'string') updatePayload.window = params.window.trim().slice(0, 20);
        if (params.queueName) updatePayload.queueName = params.queueName.trim().slice(0, 100);
        await updateDoc(ref, updatePayload);
      }
      return; // Deduplicated or re-triggered cleanly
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

export function subscribeCustomerNotifications(
  customerId: string,
  ticketRefs: UserTicketRef[],
  cb: (notifications: NotificationRecord[]) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  const businessIds = Array.from(new Set(ticketRefs.map((r) => r.businessId))).sort();
  if (!customerId || !businessIds.length) {
    cb([]);
    return () => undefined;
  }

  const byBusiness = new Map<string, NotificationRecord[]>();
  const emit = () => {
    const merged: NotificationRecord[] = [];
    for (const rows of byBusiness.values()) {
      merged.push(...rows);
    }
    merged.sort((a, b) => b.timestamp - a.timestamp);
    cb(merged);
  };

  const unsubs = businessIds.map((businessId) => {
    const path = `businesses/${businessId}/notifications`;
    const q = query(
      collection(db, 'businesses', businessId, 'notifications'),
      where('customerId', '==', customerId)
    );
    return onSnapshot(
      q,
      (snap) => {
        byBusiness.set(
          businessId,
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationRecord, 'id'>) }))
        );
        emit();
      },
      (error) => {
        console.warn(`Firestore customer notification listener warning at ${path}:`, error);
        onError?.(error);
      }
    );
  });

  return () => {
    unsubs.forEach((unsub) => unsub());
  };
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

export function getNotificationToastType(type: NotificationType): 'info' | 'success' | 'warning' {
  if (type === 'called' || type === 'recalled' || type === 'completed' || type === 'queueResumed') {
    return 'success';
  }
  if (type === 'twoAhead' || type === 'oneAhead' || type === 'skipped' || type === 'cancelled' || type === 'queuePaused') {
    return 'warning';
  }
  return 'info';
}

export function describeNotification(
  n: NotificationRecord,
  lang: Lang
): { title: string; message: string } {
  const dict = DICT[lang] || DICT.en;
  const key = `notif_${n.type}`;
  let message = dict[key] || DICT.en[key] || n.type;
  const posValue = typeof n.position === 'number' ? n.position : 1;
  message = message.replace('{position}', String(posValue));
  if (n.window) {
    const windowWord = dict.window || 'Window';
    message = `${message} (${windowWord} ${n.window})`;
  }
  return {
    title: dict.appName || 'MaSaRi',
    message,
  };
}

export function deriveWaitingPositionFromNotifications(
  notifications: NotificationRecord[],
  fallbackWaitingCount?: number
): number {
  const latestSkippedTs = notifications.find((n) => n.type === 'skipped')?.timestamp || 0;
  const oneAhead = notifications.find((n) => n.type === 'oneAhead' && n.timestamp > latestSkippedTs);
  if (oneAhead) return 1;
  const twoAhead = notifications.find((n) => n.type === 'twoAhead' && n.timestamp > latestSkippedTs);
  if (twoAhead) return 2;
  const created = notifications.find((n) => n.type === 'created' && n.timestamp > latestSkippedTs);
  if (created && typeof created.position === 'number' && created.position > 0) {
    return created.position;
  }
  if (typeof fallbackWaitingCount === 'number' && fallbackWaitingCount > 0) {
    return fallbackWaitingCount;
  }
  return 0;
}

