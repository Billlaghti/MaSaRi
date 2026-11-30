import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase/config';
import {
  SCHEMA_LIMITS,
  type Branch,
  type Business,
  type PublicDisplaySnapshot,
  type Queue,
  type Ticket,
  type TicketCodeIndex,
  type TicketSource,
  type UserTicketRef,
} from '../types/models';
import { uid } from '../utils/format';
import { normalizeCompanyUsername } from './businessService';
import { createOrDedupeNotification } from './notificationService';

function randomSuffix(length = 3): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function sortWaitingTickets(tickets: Ticket[]): Ticket[] {
  return tickets
    .filter((t) => t.status === 'waiting')
    .slice()
    .sort((a, b) => {
      if (Boolean(b.priority) !== Boolean(a.priority)) return b.priority ? 1 : -1;
      return a.joinedAt - b.joinedAt;
    });
}

export function sortActiveTickets(tickets: Ticket[]): Ticket[] {
  return tickets
    .filter((t) => t.status === 'called' || t.status === 'serving')
    .slice()
    .sort((a, b) => (b.calledAt || 0) - (a.calledAt || 0));
}

export function computeQueueStats(tickets: Ticket[], queueId: string) {
  const all = tickets.filter((t) => t.queueId === queueId);
  return {
    waiting: all.filter((t) => t.status === 'waiting').length,
    called: all.filter((t) => t.status === 'called').length,
    serving: all.filter((t) => t.status === 'serving').length,
    completed: all.filter((t) => t.status === 'completed').length,
    cancelled: all.filter((t) => t.status === 'cancelled').length,
    total: all.length,
  };
}

export function positionInQueue(tickets: Ticket[], ticketId: string): number {
  const target = tickets.find((t) => t.id === ticketId);
  if (!target || target.status !== 'waiting') return 0;
  const waiting = sortWaitingTickets(tickets.filter((t) => t.queueId === target.queueId));
  return waiting.findIndex((t) => t.id === ticketId) + 1;
}

export function subscribeBusinessTickets(
  businessId: string,
  cb: (tickets: Ticket[]) => void
): Unsubscribe {
  const path = `businesses/${businessId}/tickets`;
  return onSnapshot(
    collection(db, 'businesses', businessId, 'tickets'),
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Ticket, 'id'>) })));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export function subscribeQueueTickets(
  businessId: string,
  queueId: string,
  cb: (tickets: Ticket[]) => void
): Unsubscribe {
  const path = `businesses/${businessId}/tickets`;
  const q = query(collection(db, 'businesses', businessId, 'tickets'), where('queueId', '==', queueId));
  return onSnapshot(
    q,
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Ticket, 'id'>) })));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export function subscribeCustomerBusinessTickets(
  businessId: string,
  customerId: string,
  cb: (tickets: Ticket[]) => void
): Unsubscribe {
  const path = `businesses/${businessId}/tickets`;
  const q = query(
    collection(db, 'businesses', businessId, 'tickets'),
    where('customerId', '==', customerId)
  );
  return onSnapshot(
    q,
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Ticket, 'id'>) })));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export function subscribeTicket(
  businessId: string,
  ticketId: string,
  cb: (ticket: Ticket | null) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  const path = `businesses/${businessId}/tickets/${ticketId}`;
  return onSnapshot(
    doc(db, 'businesses', businessId, 'tickets', ticketId),
    (snap) => {
      if (!snap.exists()) {
        cb(null);
        return;
      }
      cb({ id: snap.id, ...(snap.data() as Omit<Ticket, 'id'>) });
    },
    (error) => {
      if (onError) {
        console.warn(`Firestore ticket listener warning at ${path}:`, error);
        onError(error);
        return;
      }
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeTicketCodeIndex(
  code: string,
  cb: (indexDoc: TicketCodeIndex | null) => void
): Unsubscribe {
  const cleanCode = code.trim().toUpperCase();
  const path = `ticketCodes/${cleanCode}`;
  return onSnapshot(
    doc(db, 'ticketCodes', cleanCode),
    (snap) => {
      if (!snap.exists()) {
        cb(null);
        return;
      }
      cb(snap.data() as TicketCodeIndex);
    },
    (error) => handleFirestoreError(error, OperationType.GET, path)
  );
}

export async function findTicketByCode(codeInput: string): Promise<TicketCodeIndex | null> {
  const cleanCode = codeInput.trim().toUpperCase();
  if (!cleanCode || !SCHEMA_LIMITS.TICKET_CODE_PATTERN.test(cleanCode)) return null;
  const path = `ticketCodes/${cleanCode}`;
  try {
    const snap = await getDoc(doc(db, 'ticketCodes', cleanCode));
    if (!snap.exists()) return null;
    return snap.data() as TicketCodeIndex;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeCustomerTicketRefs(
  userId: string,
  cb: (refs: UserTicketRef[]) => void
): Unsubscribe {
  const path = `users/${userId}/ticketRefs`;
  return onSnapshot(
    collection(db, 'users', userId, 'ticketRefs'),
    (snap) => {
      const refs = snap.docs
        .map((d) => d.data() as UserTicketRef)
        .sort((a, b) => b.joinedAt - a.joinedAt);
      cb(refs);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function getTicket(businessId: string, ticketId: string): Promise<Ticket | null> {
  const path = `businesses/${businessId}/tickets/${ticketId}`;
  try {
    const snap = await getDoc(doc(db, 'businesses', businessId, 'tickets', ticketId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<Ticket, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function syncPublicDisplay(businessId: string, queueId: string): Promise<void> {
  const path = `businesses/${businessId}/publicDisplay/${queueId}`;
  try {
    const [queueSnap, ticketsSnap] = await Promise.all([
      getDoc(doc(db, 'businesses', businessId, 'queues', queueId)),
      getDocs(query(collection(db, 'businesses', businessId, 'tickets'), where('queueId', '==', queueId))),
    ]);
    if (!queueSnap.exists()) return;
    const queue = { id: queueSnap.id, ...(queueSnap.data() as Omit<Queue, 'id'>) };
    const branchSnap = await getDoc(doc(db, 'businesses', businessId, 'branches', queue.branchId));
    const branch = branchSnap.exists() ? (branchSnap.data() as Branch) : null;

    const tickets = ticketsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Ticket, 'id'>) }));
    const waitingTickets = sortWaitingTickets(tickets);
    const serving = sortActiveTickets(tickets)[0] || null;
    const next = waitingTickets[0] || null;

    const snapshotPayload: Record<string, unknown> = {
      businessId,
      queueId,
      branchName: branch?.name || '',
      branchNameAr: branch?.nameAr || '',
      queueName: queue.name,
      queueNameAr: queue.nameAr || '',
      status: queue.status,
      enabled: queue.enabled,
      servingNumber: serving ? serving.number : '',
      servingWindow: serving?.window || '',
      nextNumber: next ? next.number : '',
      waitingCount: waitingTickets.length,
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'businesses', businessId, 'publicDisplay', queueId), snapshotPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribePublicDisplay(
  businessId: string,
  queueId: string,
  cb: (snapshot: PublicDisplaySnapshot | null) => void
): Unsubscribe {
  const path = `businesses/${businessId}/publicDisplay/${queueId}`;
  return onSnapshot(
    doc(db, 'businesses', businessId, 'publicDisplay', queueId),
    (snap) => {
      if (!snap.exists()) {
        cb(null);
        return;
      }
      cb(snap.data() as PublicDisplaySnapshot);
    },
    (error) => handleFirestoreError(error, OperationType.GET, path)
  );
}

export function subscribeBusinessPublicDisplays(
  businessId: string,
  cb: (snapshots: Record<string, PublicDisplaySnapshot>) => void
): Unsubscribe {
  const path = `businesses/${businessId}/publicDisplay`;
  return onSnapshot(
    collection(db, 'businesses', businessId, 'publicDisplay'),
    (snap) => {
      const map: Record<string, PublicDisplaySnapshot> = {};
      snap.docs.forEach((d) => {
        map[d.id] = d.data() as PublicDisplaySnapshot;
      });
      cb(map);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

async function isBusinessNotificationsEnabled(businessId: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'businesses', businessId));
    if (!snap.exists()) return true;
    return (snap.data() as Business).notificationsEnabled !== false;
  } catch {
    return true;
  }
}

async function notifyQueuePositions(businessId: string, queueId: string): Promise<void> {
  try {
    const enabled = await isBusinessNotificationsEnabled(businessId);
    if (!enabled) return;

    const snap = await getDocs(
      query(
        collection(db, 'businesses', businessId, 'tickets'),
        where('queueId', '==', queueId)
      )
    );
    const tickets = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Ticket, 'id'>) }));
    const waiting = sortWaitingTickets(tickets);
    for (let idx = 0; idx < waiting.length; idx++) {
      const position = idx + 1;
      const ticket = waiting[idx];
      if (position === 2) {
        await createOrDedupeNotification({
          businessId,
          ticketId: ticket.id,
          customerId: ticket.customerId,
          type: 'twoAhead',
          position,
          ticketNumber: ticket.number,
          retriggerIfOlderThan: ticket.joinedAt,
        });
      }
      if (position === 1) {
        await createOrDedupeNotification({
          businessId,
          ticketId: ticket.id,
          customerId: ticket.customerId,
          type: 'oneAhead',
          position,
          ticketNumber: ticket.number,
          retriggerIfOlderThan: ticket.joinedAt,
        });
      }
    }
  } catch (err) {
    // Do not block queue operations if notification sync warns
    console.warn('Queue position notification sync warning:', err);
  }
}

/**
 * Generates a unique ticket atomically via Firestore transaction.
 * Used identically by Customer Join/Book and Admin Walk-in Create Ticket.
 */
export async function createTicket(params: {
  businessId: string;
  queueId: string;
  source: TicketSource;
  customerId?: string;
  customerName?: string;
}): Promise<Ticket> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required');

  const ticketId = uid('tk');
  const now = Date.now();
  const path = `businesses/${params.businessId}/tickets/${ticketId}`;

  const businessSnap = await getDoc(doc(db, 'businesses', params.businessId));
  if (!businessSnap.exists()) throw new Error('Business not found');
  const business = businessSnap.data() as Business;

  const prefix = normalizeCompanyUsername(business.companyUsername || 'WL');
  let uniqueCode = `${prefix}${randomSuffix(3)}`;
  for (let attempt = 0; attempt < 12; attempt++) {
    const candidate = `${prefix}${randomSuffix(3)}`;
    const codeSnap = await getDoc(doc(db, 'ticketCodes', candidate));
    if (!codeSnap.exists()) {
      uniqueCode = candidate;
      break;
    }
  }

  let createdTicket: Ticket | null = null;
  let queueName = '';

  try {
    await runTransaction(db, async (tx) => {
      const queueRef = doc(db, 'businesses', params.businessId, 'queues', params.queueId);
      const queueSnap = await tx.get(queueRef);
      if (!queueSnap.exists()) throw new Error('Queue not found');
      const queue = queueSnap.data() as Queue;
      if (!queue.enabled || queue.status !== 'open') {
        throw new Error('Queue is not open');
      }
      queueName = queue.name;

      const branchSnap = await tx.get(doc(db, 'businesses', params.businessId, 'branches', queue.branchId));
      const branch = branchSnap.exists() ? (branchSnap.data() as Branch) : null;

      const codeRef = doc(db, 'ticketCodes', uniqueCode);
      const codeCheck = await tx.get(codeRef);
      if (codeCheck.exists()) {
        uniqueCode = `${prefix}${randomSuffix(4)}`;
      }

      const ticketRef = doc(db, 'businesses', params.businessId, 'tickets', ticketId);
      const ticketPayload: Record<string, unknown> = {
        businessId: params.businessId,
        queueId: params.queueId,
        branchId: queue.branchId,
        number: uniqueCode,
        status: 'waiting',
        source: params.source,
        createdBy: currentUser.uid,
        priority: false,
        window: '',
        joinedAt: now,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (params.customerId) {
        ticketPayload.customerId = params.customerId;
      }
      const cleanCustomerName = (params.customerName || '').trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
      if (cleanCustomerName) {
        ticketPayload.customerName = cleanCustomerName;
      }

      tx.update(queueRef, {
        ticketCounter: (queue.ticketCounter || 0) + 1,
        updatedAt: serverTimestamp(),
      });

      tx.set(ticketRef, ticketPayload);

      tx.set(doc(db, 'ticketCodes', uniqueCode), {
        code: uniqueCode,
        ticketId,
        businessId: params.businessId,
        queueId: params.queueId,
        businessName: business.businessName.slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
        branchName: (branch?.name || '').slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
        branchNameAr: (branch?.nameAr || '').slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
        queueName: queue.name.slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
        queueNameAr: (queue.nameAr || '').slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
        status: 'waiting',
        window: '',
        joinedAt: now,
        updatedAt: serverTimestamp(),
      });

      if (params.source === 'online' && params.customerId === currentUser.uid) {
        tx.set(doc(db, 'users', currentUser.uid, 'ticketRefs', ticketId), {
          ticketId,
          businessId: params.businessId,
          queueId: params.queueId,
          number: uniqueCode,
          joinedAt: now,
          createdAt: serverTimestamp(),
        });
      }

      createdTicket = {
        id: ticketId,
        businessId: params.businessId,
        queueId: params.queueId,
        branchId: queue.branchId,
        number: uniqueCode,
        status: 'waiting',
        source: params.source,
        customerId: params.customerId,
        customerName: cleanCustomerName || undefined,
        createdBy: currentUser.uid,
        priority: false,
        window: '',
        joinedAt: now,
      };
    });

    if (!createdTicket) throw new Error('Ticket creation failed');
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  // Stage 2: Secondary post-booking sync (position estimate, notification, display refresh).
  // The ticket is already committed in Firestore; never fail the booking if secondary sync errors.
  try {
    let pos = 1;
    if (params.source === 'walkin') {
      const allSnap = await getDocs(
        query(collection(db, 'businesses', params.businessId, 'tickets'), where('queueId', '==', params.queueId))
      );
      const allTickets = allSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Ticket, 'id'>) }));
      pos = positionInQueue(allTickets, ticketId) || 1;
    } else {
      const displaySnap = await getDoc(
        doc(db, 'businesses', params.businessId, 'publicDisplay', params.queueId)
      ).catch(() => null);
      const waitingBefore = displaySnap?.exists()
        ? Number((displaySnap.data() as PublicDisplaySnapshot).waitingCount || 0)
        : 0;
      pos = Math.max(1, waitingBefore + 1);
    }

    await createOrDedupeNotification({
      businessId: params.businessId,
      ticketId,
      customerId: params.customerId,
      type: 'created',
      position: pos,
      queueName,
      ticketNumber: uniqueCode,
    });

    if (params.source === 'walkin') {
      await syncPublicDisplay(params.businessId, params.queueId);
    }
  } catch (secondaryError) {
    console.warn('Secondary post-booking sync warning (ticket already created):', secondaryError);
  }

  return createdTicket;
}

export async function callNextTicket(
  businessId: string,
  queueId: string,
  windowNumber: string
): Promise<Ticket | null> {
  const path = `businesses/${businessId}/tickets`;
  try {
    const snap = await getDocs(
      query(collection(db, 'businesses', businessId, 'tickets'), where('queueId', '==', queueId))
    );
    const tickets = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Ticket, 'id'>) }));
    const next = sortWaitingTickets(tickets)[0];
    if (!next) return null;

    const cleanWindow = windowNumber.trim().slice(0, SCHEMA_LIMITS.MAX_WINDOW_LEN);
    const calledAt = Date.now();

    const batch = writeBatch(db);
    batch.update(doc(db, 'businesses', businessId, 'tickets', next.id), {
      status: 'called',
      calledAt,
      window: cleanWindow,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'ticketCodes', next.number), {
      status: 'called',
      window: cleanWindow,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'businesses', businessId, 'queues', queueId), {
      defaultWindow: cleanWindow,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    if (await isBusinessNotificationsEnabled(businessId)) {
      await createOrDedupeNotification({
        businessId,
        ticketId: next.id,
        customerId: next.customerId,
        type: 'called',
        window: cleanWindow,
        ticketNumber: next.number,
        retriggerIfOlderThan: next.joinedAt,
      });
    }
    await notifyQueuePositions(businessId, queueId);
    await syncPublicDisplay(businessId, queueId);

    return { ...next, status: 'called', calledAt, window: cleanWindow };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recallTicket(businessId: string, ticket: Ticket): Promise<void> {
  const path = `businesses/${businessId}/tickets/${ticket.id}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'tickets', ticket.id), {
      calledAt: Date.now(),
      updatedAt: serverTimestamp(),
    });
    if (await isBusinessNotificationsEnabled(businessId)) {
      await createOrDedupeNotification({
        businessId,
        ticketId: ticket.id,
        customerId: ticket.customerId,
        type: 'recalled',
        window: ticket.window,
        ticketNumber: ticket.number,
        allowRecallUpdate: true,
      });
    }
    await syncPublicDisplay(businessId, ticket.queueId);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function startServingTicket(businessId: string, ticket: Ticket): Promise<void> {
  const path = `businesses/${businessId}/tickets/${ticket.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'businesses', businessId, 'tickets', ticket.id), {
      status: 'serving',
      servingAt: Date.now(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'ticketCodes', ticket.number), {
      status: 'serving',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await syncPublicDisplay(businessId, ticket.queueId);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function skipTicket(businessId: string, ticket: Ticket): Promise<void> {
  const path = `businesses/${businessId}/tickets/${ticket.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'businesses', businessId, 'tickets', ticket.id), {
      status: 'waiting',
      joinedAt: Date.now(),
      calledAt: null,
      servingAt: null,
      window: '',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'ticketCodes', ticket.number), {
      status: 'waiting',
      window: '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await createOrDedupeNotification({
      businessId,
      ticketId: ticket.id,
      customerId: ticket.customerId,
      type: 'skipped',
      ticketNumber: ticket.number,
      allowRepeat: true,
    });
    await notifyQueuePositions(businessId, ticket.queueId);
    await syncPublicDisplay(businessId, ticket.queueId);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function completeTicket(businessId: string, ticket: Ticket): Promise<void> {
  const path = `businesses/${businessId}/tickets/${ticket.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'businesses', businessId, 'tickets', ticket.id), {
      status: 'completed',
      completedAt: Date.now(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'ticketCodes', ticket.number), {
      status: 'completed',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await createOrDedupeNotification({
      businessId,
      ticketId: ticket.id,
      customerId: ticket.customerId,
      type: 'completed',
      ticketNumber: ticket.number,
    });
    await syncPublicDisplay(businessId, ticket.queueId);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelTicket(
  businessId: string,
  ticket: Ticket,
  asStaff = false
): Promise<void> {
  const path = `businesses/${businessId}/tickets/${ticket.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'businesses', businessId, 'tickets', ticket.id), {
      status: 'cancelled',
      cancelledAt: Date.now(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'ticketCodes', ticket.number), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  try {
    await createOrDedupeNotification({
      businessId,
      ticketId: ticket.id,
      customerId: ticket.customerId,
      type: 'cancelled',
      ticketNumber: ticket.number,
    });

    if (asStaff) {
      await notifyQueuePositions(businessId, ticket.queueId);
      await syncPublicDisplay(businessId, ticket.queueId);
    }
  } catch (secondaryError) {
    console.warn('Secondary post-cancel sync warning (ticket already cancelled):', secondaryError);
  }
}

export async function moveTicketToQueue(
  businessId: string,
  ticket: Ticket,
  newQueue: Queue
): Promise<void> {
  const path = `businesses/${businessId}/tickets/${ticket.id}`;
  const oldQueueId = ticket.queueId;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'businesses', businessId, 'tickets', ticket.id), {
      queueId: newQueue.id,
      branchId: newQueue.branchId,
      status: 'waiting',
      joinedAt: Date.now(),
      calledAt: null,
      window: '',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'ticketCodes', ticket.number), {
      status: 'waiting',
      window: '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await Promise.all([
      notifyQueuePositions(businessId, oldQueueId),
      notifyQueuePositions(businessId, newQueue.id),
      syncPublicDisplay(businessId, oldQueueId),
      syncPublicDisplay(businessId, newQueue.id),
    ]);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setTicketPriority(
  businessId: string,
  ticketId: string,
  priority: boolean,
  queueId?: string
): Promise<void> {
  const path = `businesses/${businessId}/tickets/${ticketId}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'tickets', ticketId), {
      priority,
      updatedAt: serverTimestamp(),
    });
    let resolvedQueueId = queueId;
    if (!resolvedQueueId) {
      const snap = await getDoc(doc(db, 'businesses', businessId, 'tickets', ticketId));
      resolvedQueueId = snap.exists() ? (snap.data() as Ticket).queueId : undefined;
    }
    if (resolvedQueueId) {
      await Promise.all([
        notifyQueuePositions(businessId, resolvedQueueId),
        syncPublicDisplay(businessId, resolvedQueueId),
      ]);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function notifyQueueStatusChange(
  businessId: string,
  queue: Queue,
  nextStatus: 'open' | 'paused'
): Promise<void> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'businesses', businessId, 'tickets'),
        where('queueId', '==', queue.id)
      )
    );
    const waiting = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Ticket, 'id'>) }))
      .filter((t) => t.status === 'waiting');

    const type = nextStatus === 'paused' ? 'queuePaused' : 'queueResumed';
    await Promise.all(
      waiting.map((t) =>
        createOrDedupeNotification({
          businessId,
          ticketId: t.id,
          customerId: t.customerId,
          type,
          queueName: queue.name,
          ticketNumber: t.number,
          allowRepeat: true,
        })
      )
    );
    await syncPublicDisplay(businessId, queue.id);
  } catch (err) {
    console.warn('Queue status notification warning:', err);
  }
}
