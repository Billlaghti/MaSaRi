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
