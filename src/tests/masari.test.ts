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
  positionInQueue,
  sortActiveTickets,
  sortWaitingTickets,
} from '../services/queueService';
import {
  describeNotification,
  deterministicNotificationId,
} from '../services/notificationService';
import { estimateWaitMinutes } from '../utils/format';
import {
  isValidEmailFormat,
  isValidUsernameFormat,
  mapFirebaseAuthError,
  normalizeUsername,
  validateBusinessRegistrationInput,
  validateRegistrationInput,
} from '../services/authService';
import type { NotificationRecord, Ticket } from '../types/models';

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
  ];

  it('places priority tickets ahead of older standard waiting tickets', () => {
    const ordered = sortWaitingTickets(tickets);
    expect(ordered.map((t) => t.id)).toEqual(['t2', 't1', 't3']);
  });

  it('computes queue positions accurately', () => {
    expect(positionInQueue(tickets, 't2')).toBe(1);
    expect(positionInQueue(tickets, 't1')).toBe(2);
    expect(positionInQueue(tickets, 't3')).toBe(3);
    expect(positionInQueue(tickets, 't4')).toBe(0);
  });

  it('computes active serving list and aggregate stats', () => {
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
});

describe('Notifications deduplication & localization', () => {
  it('builds deterministic event IDs per ticket and type', () => {
    expect(deterministicNotificationId('tk_abc', 'called')).toBe('tk_abc_called');
    expect(deterministicNotificationId('tk_abc', 'oneAhead')).toBe('tk_abc_oneAhead');
  });

  it('formats bilingual notification copy with counter window', () => {
    const rec: NotificationRecord = {
      id: 'tk_abc_called',
      businessId: 'biz_1',
      ticketId: 'tk_abc',
      type: 'called',
      window: '4',
      read: false,
      pushSent: false,
      timestamp: Date.now(),
    };

    const en = describeNotification(rec, 'en');
    expect(en.title).toBe('MaSaRi');
    expect(en.message).toContain('(Window 4)');

    const ar = describeNotification(rec, 'ar');
    expect(ar.title).toBe('مَسَاري');
    expect(ar.message).toContain('(الشباك 4)');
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
