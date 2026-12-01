import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  writeBatch,
  query,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, auth, handleFirestoreError, OperationType } from '../firebase/config';
import { SCHEMA_LIMITS, type Business, type Branch, type Queue } from '../types/models';
import { uid } from '../utils/format';

export function normalizeCompanyUsername(value: string): string {
  return (value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, SCHEMA_LIMITS.MAX_COMPANY_CODE_LEN);
}

export function isValidCompanyUsernameFormat(value: string): boolean {
  return SCHEMA_LIMITS.COMPANY_CODE_PATTERN.test(normalizeCompanyUsername(value));
}

export async function isCompanyUsernameAvailable(
  value: string,
  excludeBusinessId?: string | null
): Promise<boolean> {
  const code = normalizeCompanyUsername(value);
  if (!isValidCompanyUsernameFormat(code)) return false;
  const path = `companyUsernames/${code}`;
  try {
    const snap = await getDoc(doc(db, 'companyUsernames', code));
    if (!snap.exists()) return true;
    if (excludeBusinessId && snap.data().businessId === excludeBusinessId) return true;
    return false;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getBusiness(businessId: string): Promise<Business | null> {
  const path = `businesses/${businessId}`;
  try {
    const snap = await getDoc(doc(db, 'businesses', businessId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<Business, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listBusinesses(): Promise<Business[]> {
  const path = 'businesses';
  try {
    const snap = await getDocs(collection(db, 'businesses'));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Business, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateBusinessProfile(
  businessId: string,
  patch: Partial<Pick<Business, 'businessName' | 'businessNameAr' | 'defaultAvgServiceMin' | 'defaultMaxQueueSize' | 'notificationsEnabled' | 'soundEnabled'>>
): Promise<void> {
  const path = `businesses/${businessId}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (typeof patch.businessName === 'string') {
      clean.businessName = patch.businessName.trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
    }
    if (typeof patch.businessNameAr === 'string') {
      clean.businessNameAr = patch.businessNameAr.trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
    }
    if (typeof patch.defaultAvgServiceMin === 'number' && Number.isFinite(patch.defaultAvgServiceMin)) {
      clean.defaultAvgServiceMin = Math.min(
        SCHEMA_LIMITS.MAX_AVG_SERVICE_MIN,
        Math.max(SCHEMA_LIMITS.MIN_AVG_SERVICE_MIN, Math.round(patch.defaultAvgServiceMin))
      );
    }
    if (typeof patch.defaultMaxQueueSize === 'number' && Number.isFinite(patch.defaultMaxQueueSize)) {
      clean.defaultMaxQueueSize = Math.min(
        SCHEMA_LIMITS.MAX_QUEUE_SIZE,
        Math.max(SCHEMA_LIMITS.MIN_QUEUE_SIZE, Math.round(patch.defaultMaxQueueSize))
      );
    }
    if (typeof patch.notificationsEnabled === 'boolean') {
      clean.notificationsEnabled = patch.notificationsEnabled;
    }
    if (typeof patch.soundEnabled === 'boolean') {
      clean.soundEnabled = patch.soundEnabled;
    }
    await updateDoc(doc(db, 'businesses', businessId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function changeCompanyUsername(
  businessId: string,
  oldCode: string,
  newCodeInput: string
): Promise<{ ok: true; code: string } | { error: string }> {
  const ownerUid = auth.currentUser?.uid;
  if (!ownerUid) return { error: 'notAuthenticated' };
  const newCode = normalizeCompanyUsername(newCodeInput);
  if (!isValidCompanyUsernameFormat(newCode)) return { error: 'invalidCompanyUsername' };
  if (newCode === oldCode) return { ok: true, code: newCode };

  const available = await isCompanyUsernameAvailable(newCode, businessId);
  if (!available) return { error: 'companyUsernameTaken' };

  const path = `businesses/${businessId}`;
  try {
    const batch = writeBatch(db);
    if (oldCode) {
      batch.delete(doc(db, 'companyUsernames', oldCode));
    }
    batch.set(doc(db, 'companyUsernames', newCode), {
      code: newCode,
      businessId,
      ownerUid,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'businesses', businessId), {
      companyUsername: newCode,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true, code: newCode };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------- Branches ----------

export function subscribeBranches(
  businessId: string,
  cb: (branches: Branch[]) => void
): Unsubscribe {
  const path = `businesses/${businessId}/branches`;
  return onSnapshot(
    collection(db, 'businesses', businessId, 'branches'),
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Branch, 'id'>) }));
      cb(list);
    },
    (error) => {
      if (!auth.currentUser) return;
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function listBranches(businessId: string, activeOnly = false): Promise<Branch[]> {
  const path = `businesses/${businessId}/branches`;
  try {
    const ref = collection(db, 'businesses', businessId, 'branches');
    const q = activeOnly ? query(ref, where('active', '==', true)) : ref;
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Branch, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createBranch(
  businessId: string,
  input: { name: string; nameAr?: string; city?: string; address?: string; active: boolean }
): Promise<Branch> {
  const id = uid('br');
  const path = `businesses/${businessId}/branches/${id}`;
  const payload = {
    businessId,
    name: input.name.trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
    nameAr: (input.nameAr || '').trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
    city: (input.city || '').trim().slice(0, SCHEMA_LIMITS.MAX_CITY_LEN),
    address: (input.address || '').trim().slice(0, SCHEMA_LIMITS.MAX_ADDRESS_LEN),
    active: input.active,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'businesses', businessId, 'branches', id), payload);
    return { id, ...payload, createdAt: undefined, updatedAt: undefined };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBranch(
  businessId: string,
  branchId: string,
  input: { name: string; nameAr?: string; city?: string; address?: string; active: boolean }
): Promise<void> {
  const path = `businesses/${businessId}/branches/${branchId}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'branches', branchId), {
      name: input.name.trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
      nameAr: (input.nameAr || '').trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
      city: (input.city || '').trim().slice(0, SCHEMA_LIMITS.MAX_CITY_LEN),
      address: (input.address || '').trim().slice(0, SCHEMA_LIMITS.MAX_ADDRESS_LEN),
      active: input.active,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBranch(businessId: string, branchId: string): Promise<void> {
  const path = `businesses/${businessId}/branches/${branchId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'branches', branchId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Queues ----------

export function subscribeQueues(
  businessId: string,
  cb: (queues: Queue[]) => void
): Unsubscribe {
  const path = `businesses/${businessId}/queues`;
  return onSnapshot(
    collection(db, 'businesses', businessId, 'queues'),
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Queue, 'id'>) }));
      cb(list);
    },
    (error) => {
      if (!auth.currentUser) return;
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function listQueues(businessId: string, branchId?: string): Promise<Queue[]> {
  const path = `businesses/${businessId}/queues`;
  try {
    const ref = collection(db, 'businesses', businessId, 'queues');
    const q = branchId ? query(ref, where('branchId', '==', branchId)) : ref;
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Queue, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createQueue(
  businessId: string,
  input: {
    branchId: string;
    name: string;
    nameAr?: string;
    prefix: string;
    avgServiceMin: number;
    maxSize: number;
    enabled: boolean;
  }
): Promise<Queue> {
  const id = uid('q');
  const path = `businesses/${businessId}/queues/${id}`;
  const payload = {
    businessId,
    branchId: input.branchId,
    name: input.name.trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
    nameAr: (input.nameAr || '').trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN),
    prefix: input.prefix.trim().toUpperCase().slice(0, SCHEMA_LIMITS.MAX_PREFIX_LEN) || 'A',
    avgServiceMin: Math.min(
      SCHEMA_LIMITS.MAX_AVG_SERVICE_MIN,
      Math.max(SCHEMA_LIMITS.MIN_AVG_SERVICE_MIN, Math.round(Number.isFinite(input.avgServiceMin) ? input.avgServiceMin : 5))
    ),
    maxSize: Math.min(
      SCHEMA_LIMITS.MAX_QUEUE_SIZE,
      Math.max(SCHEMA_LIMITS.MIN_QUEUE_SIZE, Math.round(Number.isFinite(input.maxSize) ? input.maxSize : 50))
    ),
    status: 'open' as const,
    enabled: input.enabled,
    ticketCounter: 0,
    defaultWindow: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'businesses', businessId, 'queues', id), payload);
    return { id, ...payload, createdAt: undefined, updatedAt: undefined };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateQueue(
  businessId: string,
  queueId: string,
  patch: Partial<Pick<Queue, 'branchId' | 'name' | 'nameAr' | 'prefix' | 'avgServiceMin' | 'maxSize' | 'status' | 'enabled' | 'defaultWindow'>>
): Promise<void> {
  const path = `businesses/${businessId}/queues/${queueId}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof patch.branchId === 'string' && patch.branchId.trim()) clean.branchId = patch.branchId.trim();
  if (typeof patch.name === 'string') clean.name = patch.name.trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
  if (typeof patch.nameAr === 'string') clean.nameAr = patch.nameAr.trim().slice(0, SCHEMA_LIMITS.MAX_NAME_LEN);
  if (typeof patch.prefix === 'string') clean.prefix = patch.prefix.trim().toUpperCase().slice(0, SCHEMA_LIMITS.MAX_PREFIX_LEN) || 'A';
  if (typeof patch.avgServiceMin === 'number' && Number.isFinite(patch.avgServiceMin)) {
    clean.avgServiceMin = Math.min(SCHEMA_LIMITS.MAX_AVG_SERVICE_MIN, Math.max(SCHEMA_LIMITS.MIN_AVG_SERVICE_MIN, Math.round(patch.avgServiceMin)));
  }
  if (typeof patch.maxSize === 'number' && Number.isFinite(patch.maxSize)) {
    clean.maxSize = Math.min(SCHEMA_LIMITS.MAX_QUEUE_SIZE, Math.max(SCHEMA_LIMITS.MIN_QUEUE_SIZE, Math.round(patch.maxSize)));
  }
  if (patch.status === 'open' || patch.status === 'paused') clean.status = patch.status;
  if (typeof patch.enabled === 'boolean') clean.enabled = patch.enabled;
  if (typeof patch.defaultWindow === 'string') clean.defaultWindow = patch.defaultWindow.trim().slice(0, SCHEMA_LIMITS.MAX_WINDOW_LEN);

  try {
    await updateDoc(doc(db, 'businesses', businessId, 'queues', queueId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteQueue(businessId: string, queueId: string): Promise<void> {
  const path = `businesses/${businessId}/queues/${queueId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'queues', queueId));
    await deleteDoc(doc(db, 'businesses', businessId, 'publicDisplay', queueId)).catch(() => undefined);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
