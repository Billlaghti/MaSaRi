import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../types/models';

type StoreMap = Map<string, Record<string, unknown>>;

const { store, mockAuth, makeDocRef } = vi.hoisted(() => {
  const store: StoreMap = new Map();
  const mockAuth = {
    currentUser: { uid: 'staff_1' } as { uid: string } | null,
  };
  const makeDocRef = (path: string) => ({
    __type: 'docRef' as const,
    path,
    id: path.split('/').pop() || '',
  });
  return { store, mockAuth, makeDocRef };
});

vi.mock('../firebase/config', () => ({
  auth: mockAuth,
  db: { __type: 'mockDb' },
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  },
}));

vi.mock('firebase/firestore', () => {
  const collection = (_db: unknown, ...segments: string[]) => ({
    __type: 'colRef' as const,
    path: segments.join('/'),
  });

  const doc = (_db: unknown, ...segments: string[]) => makeDocRef(segments.join('/'));

  const where = (field: string, op: string, value: unknown) => ({
    __type: 'where' as const,
    field,
    op,
    value,
  });

  const query = (colRef: { path: string }, ...constraints: Array<{ field: string; op: string; value: unknown }>) => ({
    __type: 'queryRef' as const,
    path: colRef.path,
    constraints,
  });

  const serverTimestamp = () => 9_999_999;

  const makeSnap = (path: string, data: Record<string, unknown> | undefined) => ({
    id: path.split('/').pop() || '',
    exists: () => data !== undefined,
    data: () => (data ? { ...data } : undefined),
  });

  const getDoc = async (ref: { path: string }) => {
    return makeSnap(ref.path, store.get(ref.path));
  };

  const getDocs = async (q: { path: string; constraints?: Array<{ field: string; op: string; value: unknown }> }) => {
    const prefix = `${q.path}/`;
    const docs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
    for (const [k, v] of store.entries()) {
      if (!k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      if (rest.includes('/')) continue;
      const matches = (q.constraints || []).every((c) => {
        if (c.op === '==') return v[c.field] === c.value;
        return true;
      });
      if (matches) {
        docs.push({
          id: rest,
          data: () => ({ ...v }),
        });
      }
    }
    return { docs };
  };

  const setDoc = async (ref: { path: string }, data: Record<string, unknown>) => {
    store.set(ref.path, { ...data });
  };

  const updateDoc = async (ref: { path: string }, patch: Record<string, unknown>) => {
    const existing = store.get(ref.path);
    if (!existing) throw new Error(`Missing document at ${ref.path}`);
    store.set(ref.path, { ...existing, ...patch });
  };

  const writeBatch = () => {
    const ops: Array<() => void> = [];
    return {
      update: (ref: { path: string }, patch: Record<string, unknown>) => {
        ops.push(() => {
          const existing = store.get(ref.path) || {};
          store.set(ref.path, { ...existing, ...patch });
        });
      },
      commit: async () => {
        ops.forEach((op) => op());
      },
    };
  };

  const versions = new Map<string, number>();
  const bumpVersion = (path: string) => versions.set(path, (versions.get(path) || 0) + 1);

  const runTransaction = async (
    _db: unknown,
    fn: (tx: {
      get: (ref: { path: string }) => Promise<ReturnType<typeof makeSnap>>;
      set: (ref: { path: string }, data: Record<string, unknown>) => void;
      update: (ref: { path: string }, patch: Record<string, unknown>) => void;
    }) => Promise<unknown>
  ) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const readVersions = new Map<string, number>();
      const stagedWrites: Array<{ path: string; data: Record<string, unknown>; mode: 'set' | 'update' }> = [];
      const tx = {
        get: async (ref: { path: string }) => {
          if (!readVersions.has(ref.path)) {
            readVersions.set(ref.path, versions.get(ref.path) || 0);
          }
          return makeSnap(ref.path, store.get(ref.path));
        },
        set: (ref: { path: string }, data: Record<string, unknown>) => {
          stagedWrites.push({ path: ref.path, data: { ...data }, mode: 'set' });
        },
        update: (ref: { path: string }, patch: Record<string, unknown>) => {
          stagedWrites.push({ path: ref.path, data: { ...patch }, mode: 'update' });
        },
      };
      const result = await fn(tx);
      let conflict = false;
      for (const [p, v] of readVersions.entries()) {
        if ((versions.get(p) || 0) !== v) {
          conflict = true;
          break;
        }
      }
      if (conflict) continue;

      for (const w of stagedWrites) {
        if (w.mode === 'set') {
          store.set(w.path, w.data);
        } else {
          const cur = store.get(w.path);
          if (!cur) throw new Error(`Transaction update failed: missing ${w.path}`);
          store.set(w.path, { ...cur, ...w.data });
        }
        bumpVersion(w.path);
      }
      return result;
    }
    throw new Error('Transaction aborted after max retries');
  };

  const onSnapshot = () => () => undefined;

  return {
    collection,
    doc,
    where,
    query,
    serverTimestamp,
    getDoc,
    getDocs,
    setDoc,
    updateDoc,
    writeBatch,
    runTransaction,
    onSnapshot,
  };
});

import {
  activateIssuedTicket,
  callNextTicket,
  cancelTicket,
  completeTicket,
  createTicket,
  findTicketByCode,
  formatCallingCode,
  getTicket,
  moveTicketToQueue,
  recallTicket,
  setTicketPriority,
  skipTicket,
  startServingTicket,
  syncPublicDisplay,
} from '../services/queueService';
import { buildTicketQrPayload, parseTicketQrPayload } from '../utils/qrPayload';

function seedBaseBusiness() {
  store.clear();
  mockAuth.currentUser = { uid: 'staff_1' };

  store.set('businesses/biz_1', {
    ownerUid: 'staff_1',
    businessName: 'Well Clinic',
    companyUsername: 'WL',
    businessMode: 'queue',
    defaultAvgServiceMin: 5,
    defaultMaxQueueSize: 50,
    notificationsEnabled: true,
    soundEnabled: true,
  });

  store.set('businesses/biz_1/branches/br_1', {
    businessId: 'biz_1',
    name: 'Main Branch',
    nameAr: 'الفرع الرئيسي',
    active: true,
  });

  store.set('businesses/biz_1/branches/br_2', {
    businessId: 'biz_1',
    name: 'North Branch',
    nameAr: 'فرع الشمال',
    active: true,
  });

  store.set('businesses/biz_1/queues/q_1', {
    businessId: 'biz_1',
    branchId: 'br_1',
    name: 'General Desk',
    nameAr: 'الاستقبال',
    prefix: 'WL',
    avgServiceMin: 5,
    maxSize: 10,
    status: 'open',
    enabled: true,
    ticketCounter: 0,
  });

  store.set('businesses/biz_1/queues/q_2', {
    businessId: 'biz_1',
    branchId: 'br_2',
    name: 'Lab Desk',
    nameAr: 'المختبر',
    prefix: 'WL',
    avgServiceMin: 8,
    maxSize: 10,
    status: 'open',
    enabled: true,
    ticketCounter: 0,
  });
}

describe('queueService transactional integrity & race condition prevention', () => {
  beforeEach(() => {
    seedBaseBusiness();
  });

  it('keeps walk-in tickets inactive on creation, activates on entry, and enforces maxSize + open queue limits', async () => {
    const q1 = store.get('businesses/biz_1/queues/q_1')!;
    store.set('businesses/biz_1/queues/q_1', { ...q1, maxSize: 1 });

    // Test 1: Admin creates walk-in ticket -> issued, no queueNumber, ticketCounter remains 0
    const first = await createTicket({
      businessId: 'biz_1',
      queueId: 'q_1',
      source: 'walkin',
    });
    expect(first.status).toBe('issued');
    expect(first.queueNumber).toBeNull();
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(0);
    expect(store.get(`ticketCodes/${first.number}`)?.status).toBe('issued');
    expect(store.get(`ticketCodes/${first.number}`)?.queueNumber).toBeNull();
    expect(store.get(`businesses/biz_1/notifications/${first.id}_created`)).toBeUndefined();

    // Test 2: Reading / opening ticket for printing does NOT activate it
    const lookedUpBefore = await findTicketByCode(first.number);
    const ticketDocBefore = await getTicket('biz_1', first.id);
    expect(lookedUpBefore?.status).toBe('issued');
    expect(ticketDocBefore?.status).toBe('issued');
    expect(ticketDocBefore?.queueNumber).toBeNull();
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(0);

    // Second walk-in ticket can still be issued because first has not entered the queue yet
    const second = await createTicket({
      businessId: 'biz_1',
      queueId: 'q_1',
      source: 'walkin',
    });
    expect(second.status).toBe('issued');
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(0);

    // Customer activates first walk-in ticket -> enters waiting with queueNumber 1
    mockAuth.currentUser = null;
    const activatedFirst = await activateIssuedTicket(first.number);
    expect(activatedFirst.status).toBe('waiting');
    expect(activatedFirst.queueNumber).toBe(1);
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(1);

    mockAuth.currentUser = { uid: 'staff_1' };
    await syncPublicDisplay('biz_1', 'q_1');
    expect(store.get('businesses/biz_1/publicDisplay/q_1')?.waitingCount).toBe(1);

    // Now maxSize = 1 is full -> activating second walk-in or booking online rejects with queueFull
    mockAuth.currentUser = null;
    await expect(activateIssuedTicket(second.number)).rejects.toThrow('queueFull');

    mockAuth.currentUser = { uid: 'cust_1' };
    await expect(
      createTicket({
        businessId: 'biz_1',
        queueId: 'q_1',
        source: 'online',
        customerId: 'cust_1',
      })
    ).rejects.toThrow('queueFull');

    // Paused queue must reject both online creation and issued ticket activation
    store.set('businesses/biz_1/queues/q_1', { ...q1, maxSize: 10, status: 'paused' });
    await expect(activateIssuedTicket(second.number)).rejects.toThrow('Queue is not open');
    await expect(
      createTicket({
        businessId: 'biz_1',
        queueId: 'q_1',
        source: 'online',
        customerId: 'cust_1',
      })
    ).rejects.toThrow('Queue is not open');
  });

  it('activates issued tickets via guest Enter Code, logged-in customer, and QR scan in activation order with shared online counter', async () => {
    // Admin creates 3 walk-in tickets A, B, C (all start issued with no queueNumber)
    const tkA = await createTicket({ businessId: 'biz_1', queueId: 'q_1', source: 'walkin' });
    const tkB = await createTicket({ businessId: 'biz_1', queueId: 'q_1', source: 'walkin' });
    const tkC = await createTicket({ businessId: 'biz_1', queueId: 'q_1', source: 'walkin' });
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(0);

    // Test 6a: Online booking before walk-ins activate receives queueNumber 1 immediately
    mockAuth.currentUser = { uid: 'cust_online' };
    const online1 = await createTicket({
      businessId: 'biz_1',
      queueId: 'q_1',
      source: 'online',
      customerId: 'cust_online',
      customerName: 'Online Customer',
    });
    expect(online1.status).toBe('waiting');
    expect(online1.queueNumber).toBe(1);
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(1);
    expect(store.get(`users/cust_online/ticketRefs/${online1.id}`)?.number).toBe(online1.number);

    // Test 3a & 5: Guest enters code for ticket B first -> receives queueNumber 2
    mockAuth.currentUser = null;
    const actB = await activateIssuedTicket(tkB.number);
    expect(actB.status).toBe('waiting');
    expect(actB.queueNumber).toBe(2);
    expect(store.get(`businesses/biz_1/tickets/${tkB.id}`)?.status).toBe('waiting');
    expect(store.get(`businesses/biz_1/tickets/${tkB.id}`)?.queueNumber).toBe(2);
    expect(store.get(`businesses/biz_1/tickets/${tkB.id}`)?.customerId).toBeUndefined();
    expect(store.get('businesses/biz_1/queues/q_1')?.lastActivatedCode).toBe(tkB.number);

    // Test 4 & 5: Customer scans QR for ticket C second -> receives queueNumber 3 and claims ticketRef + created notif
    const qrPayloadC = buildTicketQrPayload(tkC.number);
    const parsedC = parseTicketQrPayload(qrPayloadC);
    expect('ticketId' in parsedC).toBe(true);
    mockAuth.currentUser = { uid: 'cust_qr' };
    const actC = await activateIssuedTicket('ticketId' in parsedC ? parsedC.ticketId : '');
    expect(actC.status).toBe('waiting');
    expect(actC.queueNumber).toBe(3);
    expect(store.get(`businesses/biz_1/tickets/${tkC.id}`)?.customerId).toBe('cust_qr');
    expect(store.get(`users/cust_qr/ticketRefs/${tkC.id}`)?.number).toBe(tkC.number);
    expect(store.get(`businesses/biz_1/notifications/${tkC.id}_created`)?.type).toBe('created');

    // Test 3b & 5: Guest activates ticket A last -> receives queueNumber 4
    mockAuth.currentUser = null;
    const actA = await activateIssuedTicket(tkA.number);
    expect(actA.queueNumber).toBe(4);
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(4);

    // Test 6b: Next online booking shares monotonic counter -> receives queueNumber 5
    mockAuth.currentUser = { uid: 'cust_online_2' };
    const online2 = await createTicket({
      businessId: 'biz_1',
      queueId: 'q_1',
      source: 'online',
      customerId: 'cust_online_2',
    });
    expect(online2.queueNumber).toBe(5);
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(5);

    // Test 7: Duplicate / concurrent activation of ticket B is idempotent and does NOT increment ticketCounter
    mockAuth.currentUser = null;
    const [dup1, dup2] = await Promise.all([
      activateIssuedTicket(tkB.number),
      activateIssuedTicket(tkB.number),
    ]);
    expect(dup1.queueNumber).toBe(2);
    expect(dup2.queueNumber).toBe(2);
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(5);

    // Staff calls next tickets -> processed strictly in activation order: online1 (1), B (2), C (3), A (4), online2 (5)
    mockAuth.currentUser = { uid: 'staff_1' };
    const called1 = await callNextTicket('biz_1', 'q_1', '1');
    const called2 = await callNextTicket('biz_1', 'q_1', '1');
    const called3 = await callNextTicket('biz_1', 'q_1', '1');
    const called4 = await callNextTicket('biz_1', 'q_1', '1');
    const called5 = await callNextTicket('biz_1', 'q_1', '1');
    expect([called1?.id, called2?.id, called3?.id, called4?.id, called5?.id]).toEqual([
      online1.id,
      tkB.id,
      tkC.id,
      tkA.id,
      online2.id,
    ]);
  });

  it('prevents double-activation when two customers race to activate the exact same issued ticket concurrently', async () => {
    const tk = await createTicket({ businessId: 'biz_1', queueId: 'q_1', source: 'walkin' });
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(0);

    mockAuth.currentUser = null;
    const [r1, r2] = await Promise.all([
      activateIssuedTicket(tk.number),
      activateIssuedTicket(tk.number),
    ]);

    expect(r1.status).toBe('waiting');
    expect(r2.status).toBe('waiting');
    expect(r1.queueNumber).toBe(1);
    expect(r2.queueNumber).toBe(1);
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(1);
  });

  it('prevents double-calling the same ticket when two callNextTicket operations race', async () => {
    store.set('businesses/biz_1/tickets/tk_1', {
      businessId: 'biz_1',
      queueId: 'q_1',
      branchId: 'br_1',
      number: 'WL001',
      status: 'waiting',
      source: 'online',
      createdBy: 'cust_1',
      customerId: 'cust_1',
      priority: false,
      joinedAt: 1000,
    });
    store.set('ticketCodes/WL001', {
      code: 'WL001',
      ticketId: 'tk_1',
      businessId: 'biz_1',
      queueId: 'q_1',
      status: 'waiting',
      joinedAt: 1000,
    });
    store.set('businesses/biz_1/tickets/tk_2', {
      businessId: 'biz_1',
      queueId: 'q_1',
      branchId: 'br_1',
      number: 'WL002',
      status: 'waiting',
      source: 'online',
      createdBy: 'cust_2',
      customerId: 'cust_2',
      priority: false,
      joinedAt: 2000,
    });
    store.set('ticketCodes/WL002', {
      code: 'WL002',
      ticketId: 'tk_2',
      businessId: 'biz_1',
      queueId: 'q_1',
      status: 'waiting',
      joinedAt: 2000,
    });

    const [c1, c2] = await Promise.all([
      callNextTicket('biz_1', 'q_1', '1'),
      callNextTicket('biz_1', 'q_1', '2'),
    ]);

    expect(c1?.id).toBe('tk_1');
    expect(c2?.id).toBe('tk_2');
    expect(store.get('businesses/biz_1/tickets/tk_1')?.status).toBe('called');
    expect(store.get('businesses/biz_1/tickets/tk_1')?.window).toBe('1');
    expect(store.get('businesses/biz_1/tickets/tk_2')?.status).toBe('called');
    expect(store.get('businesses/biz_1/tickets/tk_2')?.window).toBe('2');

    // A third call when queue has no waiting tickets returns null
    const c3 = await callNextTicket('biz_1', 'q_1', '3');
    expect(c3).toBeNull();
  });

  it('refuses callNextTicket when queue is paused', async () => {
    store.set('businesses/biz_1/queues/q_1', {
      ...store.get('businesses/biz_1/queues/q_1')!,
      status: 'paused',
    });
    store.set('businesses/biz_1/tickets/tk_1', {
      businessId: 'biz_1',
      queueId: 'q_1',
      branchId: 'br_1',
      number: 'WL001',
      status: 'waiting',
      source: 'walkin',
      createdBy: 'staff_1',
      priority: false,
      joinedAt: 1000,
    });

    const res = await callNextTicket('biz_1', 'q_1', '1');
    expect(res).toBeNull();
    expect(store.get('businesses/biz_1/tickets/tk_1')?.status).toBe('waiting');
  });

  it('handles full lifecycle, terminal state locks, and queue moves while keeping ticketCodes synced', async () => {
    const tk: Ticket = {
      id: 'tk_10',
      businessId: 'biz_1',
      queueId: 'q_1',
      branchId: 'br_1',
      number: 'WL010',
      status: 'waiting',
      source: 'online',
      customerId: 'cust_10',
      createdBy: 'cust_10',
      priority: false,
      joinedAt: 1000,
    };
    store.set('businesses/biz_1/tickets/tk_10', { ...tk });
    store.set('ticketCodes/WL010', {
      code: 'WL010',
      ticketId: 'tk_10',
      businessId: 'biz_1',
      queueId: 'q_1',
      branchName: 'Main Branch',
      queueName: 'General Desk',
      status: 'waiting',
      joinedAt: 1000,
    });

    // Move across branches within same business updates ticket + ticketCodes metadata
    await moveTicketToQueue('biz_1', tk, {
      id: 'q_2',
      businessId: 'biz_1',
      branchId: 'br_2',
      name: 'Lab Desk',
      nameAr: 'المختبر',
      prefix: 'WL',
      avgServiceMin: 8,
      maxSize: 10,
      status: 'open',
      enabled: true,
      ticketCounter: 0,
    });
    expect(store.get('businesses/biz_1/tickets/tk_10')?.queueId).toBe('q_2');
    expect(store.get('businesses/biz_1/tickets/tk_10')?.branchId).toBe('br_2');
    expect(store.get('ticketCodes/WL010')?.queueId).toBe('q_2');
    expect(store.get('ticketCodes/WL010')?.queueName).toBe('Lab Desk');
    expect(store.get('ticketCodes/WL010')?.branchName).toBe('North Branch');

    // Cross-business move must throw
    await expect(
      moveTicketToQueue('biz_1', tk, {
        id: 'q_other',
        businessId: 'biz_other',
        branchId: 'br_x',
        name: 'Foreign',
        prefix: 'FX',
        avgServiceMin: 5,
        maxSize: 10,
        status: 'open',
        enabled: true,
        ticketCounter: 0,
      })
    ).rejects.toThrow('Cross-business queue move is not allowed');

    // Toggle priority, call, skip, re-call, serve, complete
    await setTicketPriority('biz_1', 'tk_10', true, 'q_2');
    expect(store.get('businesses/biz_1/tickets/tk_10')?.priority).toBe(true);

    const called = await callNextTicket('biz_1', 'q_2', '5');
    expect(called?.id).toBe('tk_10');

    await skipTicket('biz_1', { ...tk, queueId: 'q_2', branchId: 'br_2', status: 'called' });
    expect(store.get('businesses/biz_1/tickets/tk_10')?.status).toBe('waiting');

    await callNextTicket('biz_1', 'q_2', '5');
    await startServingTicket('biz_1', { ...tk, queueId: 'q_2', branchId: 'br_2', status: 'called' });
    expect(store.get('businesses/biz_1/tickets/tk_10')?.status).toBe('serving');

    await completeTicket('biz_1', { ...tk, queueId: 'q_2', branchId: 'br_2', status: 'serving' });
    expect(store.get('businesses/biz_1/tickets/tk_10')?.status).toBe('completed');
    expect(store.get('ticketCodes/WL010')?.status).toBe('completed');

    // Terminal state lock: cancelling or prioritizing after completion is safely ignored
    await cancelTicket('biz_1', { ...tk, status: 'waiting' }, true);
    await setTicketPriority('biz_1', 'tk_10', false, 'q_2');
    expect(store.get('businesses/biz_1/tickets/tk_10')?.status).toBe('completed');
    expect(store.get('businesses/biz_1/tickets/tk_10')?.priority).toBe(true);
  });

  it('creates immediate Walk-in Customer tickets with atomic callingCode sharing queue counter, enforces maxSize, suppresses customer notifications, and keeps callingCode immutable', async () => {
    // Mix concurrent immediate walk-ins and online booking sharing the exact same counter
    const [w1, w2, online1] = await Promise.all([
      createTicket({
        businessId: 'biz_1',
        queueId: 'q_1',
        source: 'walkin',
        customerName: 'Walkin One',
        immediateWalkin: true,
      }),
      createTicket({
        businessId: 'biz_1',
        queueId: 'q_1',
        source: 'walkin',
        immediateWalkin: true,
      }),
      createTicket({
        businessId: 'biz_1',
        queueId: 'q_1',
        source: 'online',
        customerId: 'cust_mix',
      }),
    ]);

    const assignedQueueNumbers = [w1.queueNumber, w2.queueNumber, online1.queueNumber].sort(
      (a, b) => (a || 0) - (b || 0)
    );
    expect(assignedQueueNumbers).toEqual([1, 2, 3]);
    expect(store.get('businesses/biz_1/queues/q_1')?.ticketCounter).toBe(3);

    expect(w1.status).toBe('waiting');
    expect(w1.callingCode).toBe(formatCallingCode(w1.queueNumber!));
    expect(w1.customerId).toBeUndefined();
    expect(w1.customerName).toBe('Walkin One');
    expect(store.get(`ticketCodes/${w1.number}`)?.callingCode).toBe(w1.callingCode);

    expect(w2.status).toBe('waiting');
    expect(w2.callingCode).toBe(formatCallingCode(w2.queueNumber!));
    expect(w2.callingCode).not.toBe(w1.callingCode);

    // Online ticket in the same queue never gets a callingCode, while receiving its customer notification
    expect(online1.callingCode).toBeUndefined();
    expect(store.get(`businesses/biz_1/notifications/${online1.id}_created`)?.type).toBe('created');
    expect(store.get(`businesses/biz_1/notifications/${w1.id}_created`)).toBeUndefined();
    expect(store.get(`businesses/biz_1/notifications/${w2.id}_created`)).toBeUndefined();

    // Enforce maxSize on immediate walk-in creation
    const q1 = store.get('businesses/biz_1/queues/q_1')!;
    store.set('businesses/biz_1/queues/q_1', { ...q1, maxSize: 3 });
    await syncPublicDisplay('biz_1', 'q_1');
    await expect(
      createTicket({
        businessId: 'biz_1',
        queueId: 'q_1',
        source: 'walkin',
        immediateWalkin: true,
      })
    ).rejects.toThrow('queueFull');

    // Enforce paused queue check on immediate walk-in creation
    store.set('businesses/biz_1/queues/q_1', { ...q1, maxSize: 10, status: 'paused' });
    await expect(
      createTicket({
        businessId: 'biz_1',
        queueId: 'q_1',
        source: 'walkin',
        immediateWalkin: true,
      })
    ).rejects.toThrow('Queue is not open');

    // Reopen queue and verify callingCode stays 100% immutable across priority, call, skip, recall, serve, move, complete
    store.set('businesses/biz_1/queues/q_1', { ...q1, maxSize: 10, status: 'open', ticketCounter: 3 });
    const origCode1 = w1.callingCode;
    await setTicketPriority('biz_1', w1.id, true, 'q_1');
    expect(store.get(`businesses/biz_1/tickets/${w1.id}`)?.callingCode).toBe(origCode1);

    const called = await callNextTicket('biz_1', 'q_1', '4');
    expect(called?.id).toBe(w1.id);
    expect(called?.callingCode).toBe(origCode1);
    expect(store.get(`businesses/biz_1/notifications/${w1.id}_called`)).toBeUndefined();

    await recallTicket('biz_1', called!);
    expect(store.get(`businesses/biz_1/notifications/${w1.id}_recalled`)).toBeUndefined();

    await skipTicket('biz_1', called!);
    expect(store.get(`businesses/biz_1/tickets/${w1.id}`)?.callingCode).toBe(origCode1);
    expect(store.get(`businesses/biz_1/notifications/${w1.id}_skipped`)).toBeUndefined();

    await moveTicketToQueue('biz_1', { ...w1, status: 'waiting' }, {
      id: 'q_2',
      businessId: 'biz_1',
      branchId: 'br_2',
      name: 'Lab Desk',
      prefix: 'WL',
      avgServiceMin: 8,
      maxSize: 10,
      status: 'open',
      enabled: true,
      ticketCounter: 0,
    });
    expect(store.get(`businesses/biz_1/tickets/${w1.id}`)?.callingCode).toBe(origCode1);
    expect(store.get(`ticketCodes/${w1.number}`)?.callingCode).toBe(origCode1);

    const calledInQ2 = await callNextTicket('biz_1', 'q_2', '2');
    expect(calledInQ2?.callingCode).toBe(origCode1);
    await startServingTicket('biz_1', calledInQ2!);
    await completeTicket('biz_1', { ...calledInQ2!, status: 'serving' });
    expect(store.get(`businesses/biz_1/tickets/${w1.id}`)?.callingCode).toBe(origCode1);
    expect(store.get(`ticketCodes/${w1.number}`)?.callingCode).toBe(origCode1);
    expect(store.get(`businesses/biz_1/notifications/${w1.id}_completed`)).toBeUndefined();
  });
});
