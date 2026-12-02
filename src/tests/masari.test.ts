import { describe, expect, it } from 'vitest';
import {
  buildTicketQrPayload,
  MASARI_QR_PREFIX,
  parseTicketQrPayload,
} from '../utils/qrPayload';
import {
  isValidCompanyUsernameFormat,
  normalizeCompanyUsername,
} from '../services/businessService';
import {
  computeQueueStats,
  formatCallingCode,
  isNonAppWalkinTicket,
  isValidStatusTransition,
  positionInQueue,
  sortActiveTickets,
  sortWaitingTickets,
} from '../services/queueService';
import {
  deriveWaitingPositionFromNotifications,
  describeNotification,
  deterministicNotificationId,
  extractNewlyArrivedNotifications,
  getNotificationToastType,
  markNotificationAlerted,
  wasNotificationRecentlyAlerted,
} from '../services/notificationService';
import { getBrowserNotificationPermission } from '../services/messagingService';
import { estimateWaitMinutes } from '../utils/format';
import {
  isValidEmailFormat,
  isValidUsernameFormat,
  mapFirebaseAuthError,
  normalizeUsername,
  validateBusinessRegistrationInput,
  validateRegistrationInput,
} from '../services/authService';
import type { NotificationRecord, NotificationType, Ticket } from '../types/models';

describe('MaSaRi QR payload helpers', () => {
  it('encodes and parses valid ticket QR payloads', () => {
    const payload = buildTicketQrPayload('WL4K9');
    expect(payload).toBe(`${MASARI_QR_PREFIX}WL4K9`);
    expect(parseTicketQrPayload(payload)).toEqual({ ticketId: 'WL4K9' });
  });

  it('rejects non-MaSaRi or empty QR strings', () => {
    expect(parseTicketQrPayload('https://example.com')).toEqual({ error: 'invalidQrFormat' });
    expect(parseTicketQrPayload(MASARI_QR_PREFIX)).toEqual({ error: 'invalidQrFormat' });
  });
});

describe('Company Username normalization & format validation', () => {
  it('normalizes input to uppercase alphanumeric max 3 chars', () => {
    expect(normalizeCompanyUsername(' w-l 4 a ')).toBe('WL4');
    expect(normalizeCompanyUsername('ms1')).toBe('MS1');
  });

  it('validates 1-3 alphanumeric characters', () => {
    expect(isValidCompanyUsernameFormat('WL')).toBe(true);
    expect(isValidCompanyUsernameFormat('A1B')).toBe(true);
    expect(isValidCompanyUsernameFormat('')).toBe(false);
    expect(isValidCompanyUsernameFormat('---')).toBe(false);
  });
});

describe('Authentication helpers & error mapping', () => {
  it('normalizes and validates account usernames', () => {
    expect(normalizeUsername('  Admin.User! ')).toBe('admin.user');
    expect(isValidUsernameFormat('admin')).toBe(true);
    expect(isValidUsernameFormat('customer')).toBe(true);
    expect(isValidUsernameFormat('ab')).toBe(false);
    expect(isValidUsernameFormat('invalid user!')).toBe(true); // stripped to invaliduser
    expect(isValidUsernameFormat('!!')).toBe(false);
  });

  it('validates email format and registration inputs safely', () => {
    expect(isValidEmailFormat('customer@masari.app')).toBe(true);
    expect(isValidEmailFormat('not-an-email')).toBe(false);

    expect(
      validateRegistrationInput({
        username: 'john_doe',
        email: 'john@example.com',
        password: 'password123',
        confirmPassword: 'password123',
      })
    ).toBeNull();

    expect(
      validateRegistrationInput({
        username: 'a',
        email: 'john@example.com',
        password: 'password123',
        confirmPassword: 'password123',
      })
    ).toBe('invalidUsernameFormat');

    expect(
      validateRegistrationInput({
        username: 'john_doe',
        email: 'john@example.com',
        password: '123',
        confirmPassword: '123',
      })
    ).toBe('authWeakPassword');

    expect(
      validateRegistrationInput({
        username: 'john_doe',
        email: 'john@example.com',
        password: 'password123',
        confirmPassword: 'password456',
      })
    ).toBe('passwordMismatch');
  });

  it('validates business registration inputs and company username rules', () => {
    expect(
      validateBusinessRegistrationInput({
        username: 'owner_wl',
        email: 'owner@example.com',
        password: 'password123',
        confirmPassword: 'password123',
        fullName: 'Sara Ali',
        businessName: 'Well Clinic',
        companyUsername: 'WL',
      })
    ).toBeNull();

    expect(
      validateBusinessRegistrationInput({
        username: 'owner_wl',
        email: 'owner@example.com',
        password: 'password123',
        confirmPassword: 'password123',
        fullName: '',
        businessName: 'Well Clinic',
        companyUsername: 'WL',
      })
    ).toBe('missingFields');

    expect(
      validateBusinessRegistrationInput({
        username: 'owner_wl',
        email: 'owner@example.com',
        password: 'password123',
        confirmPassword: 'password123',
        fullName: 'Sara Ali',
        businessName: 'Well Clinic',
        companyUsername: '---',
      })
    ).toBe('invalidCompanyUsername');
  });

  it('maps Firebase Authentication and OAuth error codes to clean localization keys', () => {
    expect(mapFirebaseAuthError({ code: 'auth/invalid-credential' })).toBe('authInvalidCredentials');
    expect(mapFirebaseAuthError({ code: 'auth/user-not-found' })).toBe('authInvalidCredentials');
    expect(mapFirebaseAuthError({ code: 'auth/email-already-in-use' })).toBe('authEmailAlreadyInUse');
    expect(mapFirebaseAuthError({ code: 'auth/email-already-exists' })).toBe('authEmailAlreadyInUse');
    expect(mapFirebaseAuthError({ code: 'auth/missing-email' })).toBe('authInvalidEmail');
    expect(mapFirebaseAuthError({ code: 'auth/missing-password' })).toBe('missingFields');
    expect(mapFirebaseAuthError({ code: 'auth/credential-already-in-use' })).toBe('authAccountConflict');
    expect(mapFirebaseAuthError({ code: 'auth/operation-not-allowed' })).toBe('authEmailPasswordDisabled');
    expect(mapFirebaseAuthError({ code: 'auth/popup-closed-by-user' })).toBe('authPopupCancelled');
    expect(mapFirebaseAuthError({ code: 'auth/network-request-failed' })).toBe('authNetworkError');
    expect(mapFirebaseAuthError(new Error('usernameTaken'))).toBe('usernameTaken');
    expect(mapFirebaseAuthError(new Error('companyUsernameTaken'))).toBe('companyUsernameTaken');
  });
});

describe('Queue ticket sorting, stats, and positioning', () => {
  const tickets: Ticket[] = [
    {
      id: 't1',
      businessId: 'biz_1',
      queueId: 'q_1',
      branchId: 'br_1',
      number: 'WL001',
      status: 'waiting',
      source: 'online',
      createdBy: 'u1',
      priority: false,
      joinedAt: 1000,
    },
    {
      id: 't2',
      businessId: 'biz_1',
      queueId: 'q_1',
      branchId: 'br_1',
      number: 'WL002',
      status: 'waiting',
      source: 'walkin',
      createdBy: 'admin1',
      priority: true,
      joinedAt: 2000,
    },
    {
      id: 't3',
      businessId: 'biz_1',
      queueId: 'q_1',
      branchId: 'br_1',
      number: 'WL003',
      status: 'waiting',
      source: 'online',
      createdBy: 'u2',
      priority: false,
      joinedAt: 1500,
    },
    {
      id: 't4',
      businessId: 'biz_1',
      queueId: 'q_1',
      branchId: 'br_1',
      number: 'WL004',
      status: 'called',
      source: 'online',
      createdBy: 'u3',
      priority: false,
      window: '3',
      joinedAt: 500,
      calledAt: 2500,
    },
    {
      id: 't5_issued',
      businessId: 'biz_1',
      queueId: 'q_1',
      branchId: 'br_1',
      number: 'WL005',
      queueNumber: null,
      status: 'issued',
      source: 'walkin',
      createdBy: 'admin1',
      priority: false,
      joinedAt: 100,
    },
  ];

  it('places priority tickets ahead of older standard waiting tickets and excludes issued tickets', () => {
    const ordered = sortWaitingTickets(tickets);
    expect(ordered.map((t) => t.id)).toEqual(['t2', 't1', 't3']);
  });

  it('orders waiting tickets deterministically by queueNumber when timestamps match', () => {
    const sameTs: Ticket[] = [
      { ...tickets[0], id: 'b', queueNumber: 2, joinedAt: 5000 },
      { ...tickets[0], id: 'a', queueNumber: 1, joinedAt: 5000 },
    ];
    expect(sortWaitingTickets(sameTs).map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('computes queue positions accurately and returns 0 for issued/called tickets', () => {
    expect(positionInQueue(tickets, 't2')).toBe(1);
    expect(positionInQueue(tickets, 't1')).toBe(2);
    expect(positionInQueue(tickets, 't3')).toBe(3);
    expect(positionInQueue(tickets, 't4')).toBe(0);
    expect(positionInQueue(tickets, 't5_issued')).toBe(0);
  });

  it('computes active serving list and aggregate stats excluding inactive issued tickets', () => {
    expect(sortActiveTickets(tickets).map((t) => t.id)).toEqual(['t4']);
    expect(computeQueueStats(tickets, 'q_1')).toEqual({
      waiting: 3,
      called: 1,
      serving: 0,
      completed: 0,
      cancelled: 0,
      total: 4,
    });
  });

  it('estimates wait minutes safely', () => {
    expect(estimateWaitMinutes(3, 6)).toBe(18);
    expect(estimateWaitMinutes(0, 6)).toBe(1);
  });

  it('enforces valid ticket status transitions including issued lifecycle', () => {
    expect(isValidStatusTransition('issued', 'waiting', 'customer')).toBe(true);
    expect(isValidStatusTransition('issued', 'waiting', 'staff')).toBe(true);
    expect(isValidStatusTransition('issued', 'cancelled', 'staff')).toBe(true);
    expect(isValidStatusTransition('issued', 'cancelled', 'customer')).toBe(false);
    expect(isValidStatusTransition('issued', 'called', 'staff')).toBe(false);
    expect(isValidStatusTransition('issued', 'serving', 'staff')).toBe(false);
    expect(isValidStatusTransition('issued', 'completed', 'staff')).toBe(false);

    expect(isValidStatusTransition('waiting', 'called', 'staff')).toBe(true);
    expect(isValidStatusTransition('called', 'serving', 'staff')).toBe(true);
    expect(isValidStatusTransition('called', 'completed', 'staff')).toBe(true);
    expect(isValidStatusTransition('serving', 'completed', 'staff')).toBe(true);
    expect(isValidStatusTransition('called', 'waiting', 'staff')).toBe(true);

    // Invalid shortcuts or terminal re-openings must be rejected
    expect(isValidStatusTransition('waiting', 'serving', 'staff')).toBe(false);
    expect(isValidStatusTransition('waiting', 'completed', 'staff')).toBe(false);
    expect(isValidStatusTransition('completed', 'waiting', 'staff')).toBe(false);
    expect(isValidStatusTransition('cancelled', 'called', 'staff')).toBe(false);

    // Customers may only cancel while waiting or called
    expect(isValidStatusTransition('waiting', 'cancelled', 'customer')).toBe(true);
    expect(isValidStatusTransition('called', 'cancelled', 'customer')).toBe(true);
    expect(isValidStatusTransition('serving', 'cancelled', 'customer')).toBe(false);
    expect(isValidStatusTransition('waiting', 'called', 'customer')).toBe(false);
  });

  it('formats zero-padded calling codes and distinguishes non-app walk-in tickets cleanly', () => {
    expect(formatCallingCode(1)).toBe('001');
    expect(formatCallingCode(24)).toBe('024');
    expect(formatCallingCode(105)).toBe('105');
    expect(formatCallingCode(1234)).toBe('1234');

    expect(isNonAppWalkinTicket({ callingCode: '024' })).toBe(true);
    expect(isNonAppWalkinTicket({ callingCode: '024', customerId: 'cust_1' })).toBe(false);
    expect(isNonAppWalkinTicket({})).toBe(false);
  });
});

describe('Notifications deduplication, real-time detection & localization', () => {
  it('builds deterministic event IDs per ticket and type', () => {
    expect(deterministicNotificationId('tk_abc', 'called')).toBe('tk_abc_called');
    expect(deterministicNotificationId('tk_abc', 'oneAhead')).toBe('tk_abc_oneAhead');
  });

  it('formats bilingual notification copy across all 10 MaSaRi notification types', () => {
    const allTypes: NotificationType[] = [
      'created',
      'twoAhead',
      'oneAhead',
      'called',
      'skipped',
      'recalled',
      'cancelled',
      'completed',
      'queuePaused',
      'queueResumed',
    ];

    for (const type of allTypes) {
      const rec: NotificationRecord = {
        id: `tk_abc_${type}`,
        businessId: 'biz_1',
        ticketId: 'tk_abc',
        type,
        position: type === 'created' ? 4 : undefined,
        window: type === 'called' || type === 'recalled' ? '4' : undefined,
        read: false,
        pushSent: false,
        timestamp: Date.now(),
      };

      const en = describeNotification(rec, 'en');
      const ar = describeNotification(rec, 'ar');
      expect(en.title).toBe('MaSaRi');
      expect(ar.title).toBe('مَسَاري');
      expect(en.message.length).toBeGreaterThan(5);
      expect(ar.message.length).toBeGreaterThan(5);
      expect(en.message).not.toContain('{position}');
      expect(ar.message).not.toContain('{position}');
      if (rec.window) {
        expect(en.message).toContain('(Window 4)');
        expect(ar.message).toContain('(الشباك 4)');
      }
    }
  });

  it('detects new and re-triggered notifications without spamming historical records on initial load', () => {
    const oldNotif: NotificationRecord = {
      id: 'tk_1_created',
      businessId: 'biz_1',
      ticketId: 'tk_1',
      type: 'created',
      read: false,
      pushSent: false,
      timestamp: 1000,
    };
    const recalledNotif: NotificationRecord = {
      id: 'tk_1_recalled',
      businessId: 'biz_1',
      ticketId: 'tk_1',
      type: 'recalled',
      window: '2',
      read: false,
      pushSent: false,
      timestamp: 2000,
    };

    // Initial mount suppresses old unread items while recording seen versions
    const initial = extractNewlyArrivedNotifications(new Map(), [oldNotif, recalledNotif], {
      initialized: false,
      minFreshTimestamp: 2500,
    });
    expect(initial.fresh).toHaveLength(0);
    expect(initial.nextVersions.get('biz_1_tk_1_recalled')).toBe(2000);

    // Subsequent re-trigger (timestamp bumped on recall) + brand-new notification from another business
    const recalledAgain: NotificationRecord = { ...recalledNotif, timestamp: 3500 };
    const newBizAlert: NotificationRecord = {
      id: 'tk_2_oneAhead',
      businessId: 'biz_2',
      ticketId: 'tk_2',
      type: 'oneAhead',
      read: false,
      pushSent: false,
      timestamp: 3600,
    };
    const ancientOtherBiz: NotificationRecord = {
      id: 'tk_0_created',
      businessId: 'biz_2',
      ticketId: 'tk_0',
      type: 'created',
      read: false,
      pushSent: false,
      timestamp: 900,
    };
    const alreadyRead: NotificationRecord = {
      id: 'tk_2_created',
      businessId: 'biz_2',
      ticketId: 'tk_2',
      type: 'created',
      read: true,
      pushSent: false,
      timestamp: 3550,
    };

    const next = extractNewlyArrivedNotifications(
      initial.nextVersions,
      [oldNotif, recalledAgain, newBizAlert, ancientOtherBiz, alreadyRead],
      { initialized: true, minFreshTimestamp: 2500 }
    );
    expect(next.fresh.map((n) => `${n.businessId}_${n.id}`)).toEqual([
      'biz_1_tk_1_recalled',
      'biz_2_tk_2_oneAhead',
    ]);
  });

  it('maps toast severity types, session alert dedupe keys, and browser permission safely', () => {
    expect(getNotificationToastType('called')).toBe('success');
    expect(getNotificationToastType('recalled')).toBe('success');
    expect(getNotificationToastType('oneAhead')).toBe('warning');
    expect(getNotificationToastType('queuePaused')).toBe('warning');
    expect(getNotificationToastType('created')).toBe('info');

    const key = `test_alert_${Date.now()}`;
    expect(wasNotificationRecentlyAlerted(key)).toBe(false);
    markNotificationAlerted(key);
    expect(wasNotificationRecentlyAlerted(key)).toBe(true);
    expect(getBrowserNotificationPermission()).toBe('unsupported');
  });

  it('derives accurate customer waiting position from notification stream including skip resets', () => {
    const base: NotificationRecord[] = [
      {
        id: 'tk1_oneAhead',
        businessId: 'biz_1',
        ticketId: 'tk1',
        type: 'oneAhead',
        position: 1,
        read: false,
        pushSent: false,
        timestamp: 3000,
      },
      {
        id: 'tk1_twoAhead',
        businessId: 'biz_1',
        ticketId: 'tk1',
        type: 'twoAhead',
        position: 2,
        read: false,
        pushSent: false,
        timestamp: 2000,
      },
      {
        id: 'tk1_created',
        businessId: 'biz_1',
        ticketId: 'tk1',
        type: 'created',
        position: 5,
        read: false,
        pushSent: false,
        timestamp: 1000,
      },
    ];
    expect(deriveWaitingPositionFromNotifications(base, 9)).toBe(1);

    // After a ticket is skipped at ts=4000, stale pre-skip proximity alerts are ignored and fallback applies
    const afterSkip: NotificationRecord[] = [
      {
        id: 'tk1_skipped',
        businessId: 'biz_1',
        ticketId: 'tk1',
        type: 'skipped',
        read: false,
        pushSent: false,
        timestamp: 4000,
      },
      ...base,
    ];
    expect(deriveWaitingPositionFromNotifications(afterSkip, 4)).toBe(4);
    expect(deriveWaitingPositionFromNotifications([], 3)).toBe(3);
  });
});

describe('Firestore error serialization safety', () => {
  it('does not double-wrap already serialized FirestoreErrorInfo errors', async () => {
    const { handleFirestoreError, OperationType } = await import('../firebase/config');
    const serialized = JSON.stringify({
      error: 'Missing or insufficient permissions.',
      authInfo: { userId: 'u_test', providerInfo: [{ providerId: 'google.com' }] },
      operationType: OperationType.WRITE,
      path: 'businesses/biz_1/notifications/tk_1_created',
    });

    let caught: Error | null = null;
    try {
      handleFirestoreError(new Error(serialized), OperationType.CREATE, 'businesses/biz_1/tickets/tk_1');
    } catch (err) {
      caught = err as Error;
    }

    expect(caught).not.toBeNull();
    expect(caught!.message).toBe(serialized);
  });
});
