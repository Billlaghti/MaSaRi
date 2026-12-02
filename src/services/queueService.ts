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
  where,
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
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const buf = new Uint32Array(length);
    cryptoApi.getRandomValues(buf);
    for (let i = 0; i < length; i++) {
      out += chars[buf[i] % chars.length];
    }
    return out;
  }
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function formatCallingCode(queueNumber: number): string {
  return String(Math.max(1, Math.floor(queueNumber))).padStart(3, '0');
}

export function isNonAppWalkinTicket(ticket: Pick<Ticket, 'callingCode' | 'customerId'>): boolean {
  return Boolean(ticket.callingCode && !ticket.customerId);
}

export function isValidStatusTransition(
  from: Ticket['status'],
  to: Ticket['status'],
  actor: 'staff' | 'customer' = 'staff'
): boolean {
  if (from === 'completed' || from === 'cancelled') return false;
  if (from === 'issued') {
    if (to === 'waiting') return true;
    return actor === 'staff' && to === 'cancelled';
  }
  if (actor === 'customer') {
    return (from === 'waiting' || from === 'called') && to === 'cancelled';
  }
  if (to === 'called') return from === 'waiting';
  if (to === 'serving') return from === 'called';
  if (to === 'waiting') return from === 'waiting' || from === 'called' || from === 'serving';
  if (to === 'completed') return from === 'called' || from === 'serving';
  if (to === 'cancelled') return from === 'waiting' || from === 'called' || from === 'serving';
  return false;
}

export function sortWaitingTickets(tickets: Ticket[]): Ticket[] {
  return tickets
    .filter((t) => t.status === 'waiting')
    .slice()
    .sort((a, b) => {
      if (Boolean(b.priority) !== Boolean(a.priority)) return b.priority ? 1 : -1;
      if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
      return (a.queueNumber ?? 0) - (b.queueNumber ?? 0);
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
    total: all.filter((t) => t.status !== 'issued').length,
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
    (error) => {
      if (!auth.currentUser) return;
      handleFirestoreError(error, OperationType.LIST, path);
    }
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
    (error) => {
      if (!auth.currentUser) return;
      handleFirestoreError(error, OperationType.LIST, path);
    }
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
    (error) => {
      if (!auth.currentUser) return;
      handleFirestoreError(error, OperationType.LIST, path);
    }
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
    (error) => {
      if (!auth.currentUser) return;
      handleFirestoreError(error, OperationType.LIST, path);
    }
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
      if (isNonAppWalkinTicket(ticket)) continue;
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
 * - Online customer bookings enter the waiting queue immediately with a sequential queueNumber.
 * - Admin MaSaRi-Customer tickets (`source: 'walkin'` default) are created in the inactive `issued`
 *   state (`queueNumber: null`) and only enter the waiting queue when activated by a customer.
 * - Admin Walk-in Customer tickets (`source: 'walkin'`, `immediateWalkin: true`) enter the waiting
 *   queue immediately with a sequential queueNumber and an immutable callingCode for non-app guests.
 */
export async function createTicket(params: {
  businessId: string;
  queueId: string;
  source: TicketSource;
  customerId?: string;
  customerName?: string;
  immediateWalkin?: boolean;
}): Promise<Ticket> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required');

  const isImmediateWalkin = params.source === 'walkin' && Boolean(params.immediateWalkin);
  const isIssuedWalkin = params.source === 'walkin' && !isImmediateWalkin;
  const entersWaitingQueue = !isIssuedWalkin;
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

      if (entersWaitingQueue) {
        const displaySnap = await tx.get(
          doc(db, 'businesses', params.businessId, 'publicDisplay', params.queueId)
        );
        if (queue.maxSize > 0) {
          const currentWaiting = displaySnap.exists()
            ? Number((displaySnap.data() as PublicDisplaySnapshot).waitingCount || 0)
            : 0;
          if (currentWaiting >= queue.maxSize) {
            throw new Error('queueFull');
          }
        }
      }

      const branchSnap = await tx.get(doc(db, 'businesses', params.businessId, 'branches', queue.branchId));
      const branch = branchSnap.exists() ? (branchSnap.data() as Branch) : null;

      let codeCheck = await tx.get(doc(db, 'ticketCodes', uniqueCode));
      for (let extra = 0; extra < 5 && codeCheck.exists(); extra++) {
        uniqueCode = `${prefix}${randomSuffix(4)}`;
        codeCheck = await tx.get(doc(db, 'ticketCodes', uniqueCode));
      }
      if (codeCheck.exists()) {
        throw new Error('Unable to allocate unique ticket code');
      }

      const initialStatus = isIssuedWalkin ? 'issued' : 'waiting';
      const assignedQueueNumber = isIssuedWalkin ? null : (queue.ticketCounter || 0) + 1;
      const assignedCallingCode =
        isImmediateWalkin && assignedQueueNumber !== null
          ? formatCallingCode(assignedQueueNumber)
          : undefined;

      const ticketRef = doc(db, 'businesses', params.businessId, 'tickets', ticketId);
      const ticketPayload: Record<string, unknown> = {
        businessId: params.businessId,
        queueId: params.queueId,
        branchId: queue.branchId,
        number: uniqueCode,
        queueNumber: assignedQueueNumber,
        status: initialStatus,
        source: params.source,
        createdBy: currentUser.uid,
        priority: false,
        window: '',
        joinedAt: now,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (assignedCallingCode) {
        ticketPayload.callingCode = assignedCallingCode;
      }
      if (!isImmediateWalkin && params.customerId) {
        ticketPayload.customerId = params.customerId;
      }
      const cleanCustomerName = (params.customerName || '').trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
      if (cleanCustomerName) {
        ticketPayload.customerName = cleanCustomerName;
      }

      if (entersWaitingQueue && assignedQueueNumber !== null) {
        tx.update(queueRef, {
          ticketCounter: assignedQueueNumber,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(ticketRef, ticketPayload);

      const codeIndexPayload: Record<string, unknown> = {
        code: uniqueCode,
        ticketId,
        businessId: params.businessId,
        queueId: params.queueId,
        businessName: business.businessName.slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
        branchName: (branch?.name || '').slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
        branchNameAr: (branch?.nameAr || '').slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
        queueName: queue.name.slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
        queueNameAr: (queue.nameAr || '').slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
        queueNumber: assignedQueueNumber,
        status: initialStatus,
        window: '',
        joinedAt: now,
        updatedAt: serverTimestamp(),
      };
      if (assignedCallingCode) {
        codeIndexPayload.callingCode = assignedCallingCode;
      }
      tx.set(doc(db, 'ticketCodes', uniqueCode), codeIndexPayload);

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
        queueNumber: assignedQueueNumber,
        callingCode: assignedCallingCode,
        status: initialStatus,
        source: params.source,
        customerId: !isImmediateWalkin ? params.customerId : undefined,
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

  // Stage 2: Secondary post-booking sync only applies when entering the waiting queue.
  // - Online bookings send customer-facing notification.
  // - Immediate non-app walk-ins sync the staff public display without creating customer alerts.
  // - Admin-created `issued` walk-in tickets remain inactive until a customer activates them.
  if (params.source === 'online') {
    try {
      const displaySnap = await getDoc(
        doc(db, 'businesses', params.businessId, 'publicDisplay', params.queueId)
      ).catch(() => null);
      const waitingBefore = displaySnap?.exists()
        ? Number((displaySnap.data() as PublicDisplaySnapshot).waitingCount || 0)
        : 0;
      const pos = Math.max(1, waitingBefore + 1);

      await createOrDedupeNotification({
        businessId: params.businessId,
        ticketId,
        customerId: params.customerId,
        type: 'created',
        position: pos,
        queueName,
        ticketNumber: uniqueCode,
      });
    } catch (secondaryError) {
      console.warn('Secondary post-booking sync warning (ticket already created):', secondaryError);
    }
  } else if (isImmediateWalkin) {
    try {
      await syncPublicDisplay(params.businessId, params.queueId);
    } catch (secondaryError) {
      console.warn('Secondary walk-in display sync warning (ticket already created):', secondaryError);
    }
  }

  return createdTicket;
}

/**
 * Atomically activates an inactive (`issued`) walk-in ticket when a customer enters
 * its code or scans its QR code. Assigns a sequential queueNumber in activation order,
 * increments queue.ticketCounter, and transitions status to `waiting`.
 * Idempotent if the ticket has already been activated or completed/cancelled.
 */
export async function activateIssuedTicket(codeInput: string): Promise<TicketCodeIndex> {
  const cleanCode = codeInput.trim().toUpperCase();
  if (!cleanCode || !SCHEMA_LIMITS.TICKET_CODE_PATTERN.test(cleanCode)) {
    throw new Error('ticketNotFound');
  }

  const currentUser = auth.currentUser;
  const codePath = `ticketCodes/${cleanCode}`;
  let activatedIndex: TicketCodeIndex | null = null;
  let activatedNow = false;
  let queueName = '';
  let waitingCountBefore = 0;

  try {
    await runTransaction(db, async (tx) => {
      const codeRef = doc(db, 'ticketCodes', cleanCode);
      const codeSnap = await tx.get(codeRef);
      if (!codeSnap.exists()) {
        throw new Error('ticketNotFound');
      }
      const codeData = codeSnap.data() as TicketCodeIndex;

      if (codeData.status !== 'issued') {
        activatedIndex = codeData;
        activatedNow = false;
        return;
      }

      const queueRef = doc(db, 'businesses', codeData.businessId, 'queues', codeData.queueId);
      const displayRef = doc(
        db,
        'businesses',
        codeData.businessId,
        'publicDisplay',
        codeData.queueId
      );
      const [queueSnap, displaySnap] = await Promise.all([tx.get(queueRef), tx.get(displayRef)]);

      if (!queueSnap.exists()) {
        throw new Error('Queue not found');
      }
      const queue = queueSnap.data() as Queue;
      if (queue.enabled === false || queue.status !== 'open') {
        throw new Error('Queue is not open');
      }
      queueName = queue.name;

      waitingCountBefore = displaySnap.exists()
        ? Number((displaySnap.data() as PublicDisplaySnapshot).waitingCount || 0)
        : 0;
      if (queue.maxSize > 0 && waitingCountBefore >= queue.maxSize) {
        throw new Error('queueFull');
      }

      const nextQueueNumber = (queue.ticketCounter || 0) + 1;
      const joinedAt = Date.now();
      const ticketRef = doc(db, 'businesses', codeData.businessId, 'tickets', codeData.ticketId);

      tx.update(queueRef, {
        ticketCounter: nextQueueNumber,
        lastActivatedCode: cleanCode,
        updatedAt: serverTimestamp(),
      });

      const ticketUpdate: Record<string, unknown> = {
        status: 'waiting',
        queueNumber: nextQueueNumber,
        joinedAt,
        updatedAt: serverTimestamp(),
      };
      if (currentUser) {
        ticketUpdate.customerId = currentUser.uid;
      }
      tx.update(ticketRef, ticketUpdate);

      tx.update(codeRef, {
        status: 'waiting',
        queueNumber: nextQueueNumber,
        joinedAt,
        updatedAt: serverTimestamp(),
      });

      if (currentUser) {
        tx.set(doc(db, 'users', currentUser.uid, 'ticketRefs', codeData.ticketId), {
          ticketId: codeData.ticketId,
          businessId: codeData.businessId,
          queueId: codeData.queueId,
          number: codeData.code,
          joinedAt,
          createdAt: serverTimestamp(),
        });
      }

      activatedIndex = {
        ...codeData,
        status: 'waiting',
        queueNumber: nextQueueNumber,
        joinedAt,
      };
      activatedNow = true;
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'ticketNotFound' ||
        error.message === 'Queue not found' ||
        error.message === 'Queue is not open' ||
        error.message === 'queueFull')
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, codePath);
  }

  if (!activatedIndex) {
    throw new Error('ticketNotFound');
  }
  const resultIndex: TicketCodeIndex = activatedIndex;

  if (activatedNow && currentUser) {
    try {
      await createOrDedupeNotification({
        businessId: resultIndex.businessId,
        ticketId: resultIndex.ticketId,
        customerId: currentUser.uid,
        type: 'created',
        position: Math.max(1, waitingCountBefore + 1),
        queueName: queueName || resultIndex.queueName,
        ticketNumber: resultIndex.code,
      });
    } catch (secondaryError) {
      console.warn('Secondary post-activation sync warning (ticket already activated):', secondaryError);
    }
  }

  return resultIndex;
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
    const waitingCandidates = sortWaitingTickets(tickets);
    if (!waitingCandidates.length) return null;

    const cleanWindow = windowNumber.trim().slice(0, SCHEMA_LIMITS.MAX_WINDOW_LEN);
    const calledAt = Date.now();
    let calledTicket: Ticket | null = null;

    await runTransaction(db, async (tx) => {
      const queueRef = doc(db, 'businesses', businessId, 'queues', queueId);
      const queueSnap = await tx.get(queueRef);
      if (!queueSnap.exists()) throw new Error('Queue not found');
      const queue = queueSnap.data() as Queue;
      if (queue.enabled === false || queue.status !== 'open') {
        return;
      }

      // Read candidate tickets atomically in priority/FIFO order to avoid double-calling on concurrent staff actions
      let chosen: Ticket | null = null;
      let chosenCodeExists = false;
      for (const candidate of waitingCandidates) {
        const ticketSnap = await tx.get(doc(db, 'businesses', businessId, 'tickets', candidate.id));
        if (!ticketSnap.exists()) continue;
        const liveTicket = { id: ticketSnap.id, ...(ticketSnap.data() as Omit<Ticket, 'id'>) };
        if (liveTicket.status === 'waiting' && liveTicket.queueId === queueId) {
          const codeSnap = await tx.get(doc(db, 'ticketCodes', liveTicket.number));
          chosen = liveTicket;
          chosenCodeExists = codeSnap.exists();
          break;
        }
      }

      if (!chosen) return;

      tx.update(doc(db, 'businesses', businessId, 'tickets', chosen.id), {
        status: 'called',
        calledAt,
        window: cleanWindow,
        updatedAt: serverTimestamp(),
      });
      if (chosenCodeExists) {
        tx.update(doc(db, 'ticketCodes', chosen.number), {
          status: 'called',
          window: cleanWindow,
          updatedAt: serverTimestamp(),
        });
      }
      tx.update(queueRef, {
        defaultWindow: cleanWindow,
        updatedAt: serverTimestamp(),
      });

      calledTicket = { ...chosen, status: 'called', calledAt, window: cleanWindow };
    });

    if (!calledTicket) return null;
    const claimed: Ticket = calledTicket;

    if (!isNonAppWalkinTicket(claimed) && (await isBusinessNotificationsEnabled(businessId))) {
      await createOrDedupeNotification({
        businessId,
        ticketId: claimed.id,
        customerId: claimed.customerId,
        type: 'called',
        window: cleanWindow,
        ticketNumber: claimed.number,
        retriggerIfOlderThan: claimed.joinedAt,
      });
    }
    await notifyQueuePositions(businessId, queueId);
    await syncPublicDisplay(businessId, queueId);

    return claimed;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recallTicket(businessId: string, ticket: Ticket): Promise<void> {
  const path = `businesses/${businessId}/tickets/${ticket.id}`;
  try {
    let recalledTicket: Ticket | null = null;
    await runTransaction(db, async (tx) => {
      const ticketRef = doc(db, 'businesses', businessId, 'tickets', ticket.id);
      const snap = await tx.get(ticketRef);
      if (!snap.exists()) return;
      const live = snap.data() as Ticket;
      if (live.status !== 'called' && live.status !== 'serving') return;
      tx.update(ticketRef, {
        calledAt: Date.now(),
        updatedAt: serverTimestamp(),
      });
      recalledTicket = { ...live, id: snap.id };
    });

    if (!recalledTicket) return;
    const recalled: Ticket = recalledTicket;
    if (!isNonAppWalkinTicket(recalled) && (await isBusinessNotificationsEnabled(businessId))) {
      await createOrDedupeNotification({
        businessId,
        ticketId: ticket.id,
        customerId: recalled.customerId,
        type: 'recalled',
        window: recalled.window || ticket.window,
        ticketNumber: ticket.number,
        allowRecallUpdate: true,
      });
    }
    await syncPublicDisplay(businessId, recalled.queueId);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function startServingTicket(businessId: string, ticket: Ticket): Promise<void> {
  const path = `businesses/${businessId}/tickets/${ticket.id}`;
  try {
    let updatedQueueId = ticket.queueId;
    let transitioned = false;
    await runTransaction(db, async (tx) => {
      const ticketRef = doc(db, 'businesses', businessId, 'tickets', ticket.id);
      const snap = await tx.get(ticketRef);
      if (!snap.exists()) return;
      const live = snap.data() as Ticket;
      if (!isValidStatusTransition(live.status, 'serving', 'staff')) return;
      const codeRef = doc(db, 'ticketCodes', live.number);
      const codeSnap = await tx.get(codeRef);

      tx.update(ticketRef, {
        status: 'serving',
        servingAt: Date.now(),
        updatedAt: serverTimestamp(),
      });
      if (codeSnap.exists()) {
        tx.update(codeRef, {
          status: 'serving',
          updatedAt: serverTimestamp(),
        });
      }
      updatedQueueId = live.queueId;
      transitioned = true;
    });
    if (transitioned) {
      await syncPublicDisplay(businessId, updatedQueueId);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function skipTicket(businessId: string, ticket: Ticket): Promise<void> {
  const path = `businesses/${businessId}/tickets/${ticket.id}`;
  try {
    let updatedQueueId = ticket.queueId;
    let skippedTicket: Ticket | null = null;
    await runTransaction(db, async (tx) => {
      const ticketRef = doc(db, 'businesses', businessId, 'tickets', ticket.id);
      const snap = await tx.get(ticketRef);
      if (!snap.exists()) return;
      const live = snap.data() as Ticket;
      if (!isValidStatusTransition(live.status, 'waiting', 'staff')) return;
      const codeRef = doc(db, 'ticketCodes', live.number);
      const codeSnap = await tx.get(codeRef);

      tx.update(ticketRef, {
        status: 'waiting',
        joinedAt: Date.now(),
        calledAt: null,
        servingAt: null,
        window: '',
        updatedAt: serverTimestamp(),
      });
      if (codeSnap.exists()) {
        tx.update(codeRef, {
          status: 'waiting',
          window: '',
          updatedAt: serverTimestamp(),
        });
      }
      updatedQueueId = live.queueId;
      skippedTicket = { ...live, id: snap.id };
    });

    if (!skippedTicket) return;
    const skipped: Ticket = skippedTicket;
    if (!isNonAppWalkinTicket(skipped)) {
      await createOrDedupeNotification({
        businessId,
        ticketId: ticket.id,
        customerId: skipped.customerId,
        type: 'skipped',
        ticketNumber: ticket.number,
        allowRepeat: true,
      });
    }
    await notifyQueuePositions(businessId, updatedQueueId);
    await syncPublicDisplay(businessId, updatedQueueId);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function completeTicket(businessId: string, ticket: Ticket): Promise<void> {
  const path = `businesses/${businessId}/tickets/${ticket.id}`;
  try {
    let updatedQueueId = ticket.queueId;
    let completedTicket: Ticket | null = null;
    await runTransaction(db, async (tx) => {
      const ticketRef = doc(db, 'businesses', businessId, 'tickets', ticket.id);
      const snap = await tx.get(ticketRef);
      if (!snap.exists()) return;
      const live = snap.data() as Ticket;
      if (!isValidStatusTransition(live.status, 'completed', 'staff')) return;
      const codeRef = doc(db, 'ticketCodes', live.number);
      const codeSnap = await tx.get(codeRef);

      tx.update(ticketRef, {
        status: 'completed',
        completedAt: Date.now(),
        updatedAt: serverTimestamp(),
      });
      if (codeSnap.exists()) {
        tx.update(codeRef, {
          status: 'completed',
          updatedAt: serverTimestamp(),
        });
      }
      updatedQueueId = live.queueId;
      completedTicket = { ...live, id: snap.id };
    });

    if (!completedTicket) return;
    const completed: Ticket = completedTicket;
    if (!isNonAppWalkinTicket(completed)) {
      await createOrDedupeNotification({
        businessId,
        ticketId: ticket.id,
        customerId: completed.customerId,
        type: 'completed',
        ticketNumber: ticket.number,
      });
    }
    await syncPublicDisplay(businessId, updatedQueueId);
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
  let updatedQueueId = ticket.queueId;
  let cancelledTicket: Ticket | null = null;
  try {
    await runTransaction(db, async (tx) => {
      const ticketRef = doc(db, 'businesses', businessId, 'tickets', ticket.id);
      const snap = await tx.get(ticketRef);
      if (!snap.exists()) return;
      const live = snap.data() as Ticket;
      if (!isValidStatusTransition(live.status, 'cancelled', asStaff ? 'staff' : 'customer')) {
        return;
      }
      const codeRef = doc(db, 'ticketCodes', live.number);
      const codeSnap = await tx.get(codeRef);

      tx.update(ticketRef, {
        status: 'cancelled',
        cancelledAt: Date.now(),
        updatedAt: serverTimestamp(),
      });
      if (codeSnap.exists()) {
        tx.update(codeRef, {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        });
      }
      updatedQueueId = live.queueId;
      cancelledTicket = { ...live, id: snap.id };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  if (!cancelledTicket) return;
  const cancelled: Ticket = cancelledTicket;

  try {
    if (!isNonAppWalkinTicket(cancelled)) {
      await createOrDedupeNotification({
        businessId,
        ticketId: ticket.id,
        customerId: cancelled.customerId,
        type: 'cancelled',
        ticketNumber: ticket.number,
      });
    }

    if (asStaff) {
      await notifyQueuePositions(businessId, updatedQueueId);
      await syncPublicDisplay(businessId, updatedQueueId);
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
  if (newQueue.businessId !== businessId) {
    throw new Error('Cross-business queue move is not allowed');
  }
  const path = `businesses/${businessId}/tickets/${ticket.id}`;
  let oldQueueId = ticket.queueId;
  let transitioned = false;

  try {
    await runTransaction(db, async (tx) => {
      const ticketRef = doc(db, 'businesses', businessId, 'tickets', ticket.id);
      const newQueueRef = doc(db, 'businesses', businessId, 'queues', newQueue.id);
      const newBranchRef = doc(db, 'businesses', businessId, 'branches', newQueue.branchId);
      const [ticketSnap, newQueueSnap, newBranchSnap] = await Promise.all([
        tx.get(ticketRef),
        tx.get(newQueueRef),
        tx.get(newBranchRef),
      ]);
      if (!ticketSnap.exists() || !newQueueSnap.exists()) return;

      const liveTicket = ticketSnap.data() as Ticket;
      if (liveTicket.status !== 'waiting' && liveTicket.status !== 'called') return;
      const liveNewQueue = newQueueSnap.data() as Queue;
      const newBranch = newBranchSnap.exists() ? (newBranchSnap.data() as Branch) : null;
      const codeRef = doc(db, 'ticketCodes', liveTicket.number);
      const codeSnap = await tx.get(codeRef);

      oldQueueId = liveTicket.queueId;

      tx.update(ticketRef, {
        queueId: newQueue.id,
        branchId: liveNewQueue.branchId,
        status: 'waiting',
        joinedAt: Date.now(),
        calledAt: null,
        servingAt: null,
        window: '',
        updatedAt: serverTimestamp(),
      });
      if (codeSnap.exists()) {
        tx.update(codeRef, {
          queueId: newQueue.id,
          branchName: (newBranch?.name || '').slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
          branchNameAr: (newBranch?.nameAr || '').slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
          queueName: liveNewQueue.name.slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
          queueNameAr: (liveNewQueue.nameAr || '').slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
          status: 'waiting',
          window: '',
          updatedAt: serverTimestamp(),
        });
      }
      transitioned = true;
    });

    if (!transitioned) return;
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
    let resolvedQueueId = queueId;
    let updated = false;
    await runTransaction(db, async (tx) => {
      const ticketRef = doc(db, 'businesses', businessId, 'tickets', ticketId);
      const snap = await tx.get(ticketRef);
      if (!snap.exists()) return;
      const live = snap.data() as Ticket;
      if (live.status !== 'waiting') return;
      resolvedQueueId = live.queueId;
      tx.update(ticketRef, {
        priority,
        updatedAt: serverTimestamp(),
      });
      updated = true;
    });
    if (updated && resolvedQueueId) {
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
      waiting
        .filter((t) => !isNonAppWalkinTicket(t))
        .map((t) =>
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
