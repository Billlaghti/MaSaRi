import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'admin' | 'customer';
export type BusinessMode = 'queue' | 'orders';
export type QueueStatus = 'open' | 'paused';
export type TicketStatus = 'issued' | 'waiting' | 'called' | 'serving' | 'completed' | 'cancelled';
export type TicketSource = 'online' | 'walkin';
export type NotificationType =
  | 'created'
  | 'twoAhead'
  | 'oneAhead'
  | 'called'
  | 'skipped'
  | 'recalled'
  | 'cancelled'
  | 'completed'
  | 'queuePaused'
  | 'queueResumed';

/** Validation constants synchronized with firebase-blueprint.json */
export const SCHEMA_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  USERNAME_PATTERN: /^[a-z0-9_.-]{3,30}$/,
  COMPANY_CODE_PATTERN: /^[A-Z0-9]{1,3}$/,
  TICKET_CODE_PATTERN: /^[a-zA-Z0-9_-]+$/,
  MIN_USERNAME_LEN: 3,
  MAX_USERNAME_LEN: 30,
  MAX_ID_LEN: 128,
  MAX_NAME_LEN: 100,
  MAX_CITY_LEN: 80,
  MAX_ADDRESS_LEN: 200,
  MAX_EMAIL_LEN: 200,
  MAX_PHONE_LEN: 40,
  MAX_WINDOW_LEN: 20,
  MAX_PREFIX_LEN: 4,
  MAX_TICKET_NUMBER_LEN: 12,
  MAX_CALLING_CODE_LEN: 12,
  CALLING_CODE_PATTERN: /^[0-9]{1,12}$/,
  MAX_COMPANY_CODE_LEN: 3,
  MIN_AVG_SERVICE_MIN: 1,
  MAX_AVG_SERVICE_MIN: 240,
  MIN_QUEUE_SIZE: 1,
  MAX_QUEUE_SIZE: 5000,
} as const;

export interface UserProfile {
  uid: string;
  role: UserRole;
  username?: string;
  fullName: string;
  photoURL?: string;
  businessId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UsernameLookup {
  username: string;
  email: string;
  uid: string;
  createdAt?: Timestamp;
}

export interface UserPrivateInfo {
  email: string;
  phone?: string;
  emailVerified: boolean;
  notificationsEnabled: boolean;
  soundEnabled: boolean;
  updatedAt?: Timestamp;
}

export interface UserTicketRef {
  ticketId: string;
  businessId: string;
  queueId: string;
  number: string;
  joinedAt: number;
  createdAt?: Timestamp;
}

export interface Business {
  id: string;
  ownerUid: string;
  businessName: string;
  businessNameAr?: string;
  companyUsername: string;
  businessMode: BusinessMode;
  defaultAvgServiceMin: number;
  defaultMaxQueueSize: number;
  notificationsEnabled: boolean;
  soundEnabled: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BusinessMember {
  id: string;
  uid: string;
  role: 'owner' | 'staff';
  fullName: string;
  addedBy: string;
  createdAt?: Timestamp;
}

export interface Branch {
  id: string;
  businessId: string;
  name: string;
  nameAr?: string;
  city?: string;
  address?: string;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Queue {
  id: string;
  businessId: string;
  branchId: string;
  name: string;
  nameAr?: string;
  prefix: string;
  avgServiceMin: number;
  maxSize: number;
  status: QueueStatus;
  enabled: boolean;
  ticketCounter: number;
  defaultWindow?: string;
  lastActivatedCode?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Ticket {
  id: string;
  businessId: string;
  queueId: string;
  branchId: string;
  number: string;
  queueNumber?: number | null;
  callingCode?: string;
  status: TicketStatus;
  source: TicketSource;
  customerId?: string;
  customerName?: string;
  createdBy: string;
  priority: boolean;
  window?: string;
  joinedAt: number;
  calledAt?: number | null;
  servingAt?: number | null;
  completedAt?: number | null;
  cancelledAt?: number | null;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface NotificationRecord {
  id: string;
  businessId: string;
  ticketId: string;
  customerId?: string;
  type: NotificationType;
  position?: number;
  window?: string;
  queueName?: string;
  ticketNumber?: string;
  read: boolean;
  pushSent: boolean;
  timestamp: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PublicDisplaySnapshot {
  businessId: string;
  queueId: string;
  branchName?: string;
  branchNameAr?: string;
  queueName: string;
  queueNameAr?: string;
  status: QueueStatus;
  enabled: boolean;
  servingNumber?: string;
  servingWindow?: string;
  nextNumber?: string;
  waitingCount?: number;
  updatedAt?: Timestamp;
}

export interface TicketCodeIndex {
  code: string;
  ticketId: string;
  businessId: string;
  queueId: string;
  businessName?: string;
  branchName?: string;
  branchNameAr?: string;
  queueName?: string;
  queueNameAr?: string;
  queueNumber?: number | null;
  callingCode?: string;
  status: TicketStatus;
  window?: string;
  joinedAt: number;
  updatedAt?: Timestamp;
}
