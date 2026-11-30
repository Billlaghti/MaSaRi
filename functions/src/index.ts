import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type UserRecord } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

const DATABASE_ID = 'ai-studio-ef0d3dab-49a4-4f35-b5d1-0ff7fea0119d';
const DEFAULT_BUSINESS_ID = 'biz_masari_default';
const DEFAULT_COMPANY_CODE = 'MSR';
const DEFAULT_BRANCH_ID = 'br_masari_main';
const DEFAULT_QUEUE_ID = 'q_masari_general';

if (!getApps().length) {
  initializeApp();
}

const adminAuth = getAuth();
const db = getFirestore(DATABASE_ID);
const messaging = getMessaging();

const NOTIFICATION_COPY: Record<string, string> = {
  created: 'Ticket created — you are in line',
  twoAhead: 'Almost there — 2 people ahead of you',
  oneAhead: "You're next — 1 person ahead of you",
  called: "You're being called now — please head to the counter",
  skipped: 'Your ticket was skipped',
  recalled: "You're being called again",
  cancelled: 'Your ticket was cancelled',
  completed: 'Your ticket is complete — thank you!',
  queuePaused: 'This queue has been temporarily paused',
  queueResumed: 'This queue has resumed service',
};

interface DefaultAccountSpec {
  username: string;
  email: string;
  password: string;
  fullName: string;
  role: 'admin' | 'customer';
  businessId?: string;
}

const DEFAULT_ACCOUNTS: DefaultAccountSpec[] = [
  {
    username: 'admin',
    email: 'admin@masari.app',
    password: 'admin',
    fullName: 'MaSaRi Administrator',
    role: 'admin',
    businessId: DEFAULT_BUSINESS_ID,
  },
  {
    username: 'customer',
    email: 'customer@masari.app',
    password: 'customer',
    fullName: 'MaSaRi Customer',
    role: 'customer',
  },
];

async function findOrCreateAuthUser(spec: DefaultAccountSpec): Promise<{
  user: UserRecord;
  created: boolean;
}> {
  const usernameSnap = await db.collection('usernames').doc(spec.username).get();
  if (usernameSnap.exists) {
    const uid = String(usernameSnap.data()?.uid || '');
    if (uid) {
      try {
        const existingByUid = await adminAuth.getUser(uid);
        return { user: existingByUid, created: false };
      } catch {
        // Fall through to email lookup if username doc pointed to a deleted user
      }
    }
  }

  try {
    const existingByEmail = await adminAuth.getUserByEmail(spec.email);
    return { user: existingByEmail, created: false };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (code && code !== 'auth/user-not-found') {
      throw err;
    }
  }

  const createdUser = await adminAuth.createUser({
    email: spec.email,
    password: spec.password,
    displayName: spec.fullName,
    emailVerified: false,
    disabled: false,
  });
  return { user: createdUser, created: true };
}

async function ensureDefaultBusiness(adminUid: string, adminFullName: string): Promise<void> {
  const bizRef = db.collection('businesses').doc(DEFAULT_BUSINESS_ID);
  const bizSnap = await bizRef.get();

  if (!bizSnap.exists) {
    const batch = db.batch();
    batch.set(db.collection('companyUsernames').doc(DEFAULT_COMPANY_CODE), {
      code: DEFAULT_COMPANY_CODE,
      businessId: DEFAULT_BUSINESS_ID,
      ownerUid: adminUid,
      createdAt: FieldValue.serverTimestamp(),
    });
    batch.set(bizRef, {
      ownerUid: adminUid,
      businessName: 'MaSaRi Center',
      businessNameAr: 'مركز مساري',
      companyUsername: DEFAULT_COMPANY_CODE,
      businessMode: 'queue',
      defaultAvgServiceMin: 6,
      defaultMaxQueueSize: 100,
      notificationsEnabled: true,
      soundEnabled: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    batch.set(bizRef.collection('members').doc(adminUid), {
      uid: adminUid,
      role: 'owner',
      fullName: adminFullName,
      addedBy: adminUid,
      createdAt: FieldValue.serverTimestamp(),
    });
    batch.set(bizRef.collection('branches').doc(DEFAULT_BRANCH_ID), {
      businessId: DEFAULT_BUSINESS_ID,
      name: 'Main Branch',
      nameAr: 'الفرع الرئيسي',
      city: 'Main City',
      address: 'Central Plaza',
      active: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    batch.set(bizRef.collection('queues').doc(DEFAULT_QUEUE_ID), {
      businessId: DEFAULT_BUSINESS_ID,
      branchId: DEFAULT_BRANCH_ID,
      name: 'General Service',
      nameAr: 'الخدمة العامة',
      prefix: 'A',
      avgServiceMin: 6,
      maxSize: 100,
      status: 'open',
      enabled: true,
      ticketCounter: 0,
      defaultWindow: '1',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    batch.set(bizRef.collection('publicDisplay').doc(DEFAULT_QUEUE_ID), {
      businessId: DEFAULT_BUSINESS_ID,
      queueId: DEFAULT_QUEUE_ID,
      branchName: 'Main Branch',
      branchNameAr: 'الفرع الرئيسي',
      queueName: 'General Service',
      queueNameAr: 'الخدمة العامة',
      status: 'open',
      enabled: true,
      servingNumber: '',
      servingWindow: '',
      nextNumber: '',
      waitingCount: 0,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await batch.commit();
  } else {
    const memberRef = bizRef.collection('members').doc(adminUid);
    const memberSnap = await memberRef.get();
    if (!memberSnap.exists) {
      await memberRef.set({
        uid: adminUid,
        role: 'owner',
        fullName: adminFullName,
        addedBy: adminUid,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
  }
}

async function ensureDefaultAccountsIdempotent() {
  const results: Array<{
    username: string;
    email: string;
    uid: string;
    role: string;
    created: boolean;
  }> = [];

  for (const spec of DEFAULT_ACCOUNTS) {
    const { user, created } = await findOrCreateAuthUser(spec);

    const claims =
      spec.role === 'admin'
        ? { role: 'admin', businessId: spec.businessId || DEFAULT_BUSINESS_ID }
        : { role: 'customer' };

    const existingClaims = (user.customClaims || {}) as Record<string, unknown>;
    if (
      existingClaims.role !== claims.role ||
      (claims.businessId && existingClaims.businessId !== claims.businessId)
    ) {
      await adminAuth.setCustomUserClaims(user.uid, claims);
    }

    if (spec.role === 'admin') {
      await ensureDefaultBusiness(user.uid, spec.fullName);
    }

    const userRef = db.collection('users').doc(user.uid);
    const privateRef = userRef.collection('private').doc('info');
    const usernameRef = db.collection('usernames').doc(spec.username);

    const [userSnap, privSnap, unameSnap] = await Promise.all([
      userRef.get(),
      privateRef.get(),
      usernameRef.get(),
    ]);

    const batch = db.batch();
    let hasWrites = false;

    if (!unameSnap.exists || unameSnap.data()?.uid !== user.uid || unameSnap.data()?.email !== (user.email || spec.email)) {
      batch.set(usernameRef, {
        username: spec.username,
        email: (user.email || spec.email).toLowerCase(),
        uid: user.uid,
        createdAt: unameSnap.data()?.createdAt || FieldValue.serverTimestamp(),
      });
      hasWrites = true;
    }

    if (!userSnap.exists) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        role: spec.role,
        username: spec.username,
        fullName: user.displayName || spec.fullName,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (spec.role === 'admin') {
        payload.businessId = spec.businessId || DEFAULT_BUSINESS_ID;
      }
      batch.set(userRef, payload);
      hasWrites = true;
    } else {
      const existingData = userSnap.data() || {};
      const patch: Record<string, unknown> = {};
      if (existingData.role !== spec.role) patch.role = spec.role;
      if (!existingData.username) patch.username = spec.username;
      if (spec.role === 'admin' && !existingData.businessId) {
        patch.businessId = spec.businessId || DEFAULT_BUSINESS_ID;
      }
      if (Object.keys(patch).length > 0) {
        patch.updatedAt = FieldValue.serverTimestamp();
        batch.update(userRef, patch);
        hasWrites = true;
      }
    }

    if (!privSnap.exists) {
      batch.set(privateRef, {
        email: (user.email || spec.email).toLowerCase(),
        phone: '',
        emailVerified: Boolean(user.emailVerified),
        notificationsEnabled: true,
        soundEnabled: true,
        updatedAt: FieldValue.serverTimestamp(),
      });
      hasWrites = true;
    }

    if (hasWrites) {
      await batch.commit();
    }

    results.push({
      username: spec.username,
      email: user.email || spec.email,
      uid: user.uid,
      role: spec.role,
      created,
    });
  }

  return results;
}

/**
 * Verified-admin callable endpoint to idempotently ensure default Firebase Auth
 * accounts, Custom Claims, Firestore user records, and default business data exist.
 */
export const provisionDefaultAccounts = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  if (request.auth.token.role !== 'admin' || request.auth.token.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Verified administrator claim required.');
  }

  try {
    const accounts = await ensureDefaultAccountsIdempotent();
    return { ok: true, accounts };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/invalid-password' || code === 'auth/weak-password') {
      throw new HttpsError(
        'failed-precondition',
        'Firebase Authentication rejected the 5-character default admin password ("admin"). Set Minimum Password Length to 5 in Firebase Console -> Authentication -> Settings -> Password policy, then retry.'
      );
    }
    throw new HttpsError(
      'internal',
      err instanceof Error ? err.message : 'Provisioning failed.'
    );
  }
});

/**
 * Triggered when a notification record is created or recalled under a business.
 * Sends a deduplicated FCM multicast push notification to all registered web tokens
 * of the target customer and marks `pushSent: true`.
 */
export const dispatchNotificationPush = onDocumentWritten(
  {
    database: DATABASE_ID,
    document: 'businesses/{businessId}/notifications/{notificationId}',
  },
  async (event) => {
    const after = event.data?.after;
    if (!after || !after.exists) return;

    const data = after.data() as {
      businessId: string;
      ticketId: string;
      customerId?: string;
      type: string;
      window?: string;
      ticketNumber?: string;
      pushSent?: boolean;
    };

    if (!data.customerId || data.pushSent === true) {
      return;
    }

    const tokenSnap = await db
      .collection('users')
      .doc(data.customerId)
      .collection('fcmTokens')
      .get();

    const tokens = tokenSnap.docs
      .map((d) => ({ id: d.id, token: String(d.data().token || '') }))
      .filter((t) => Boolean(t.token));

    if (!tokens.length) {
      await after.ref.update({
        pushSent: true,
        updatedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    const baseBody = NOTIFICATION_COPY[data.type] || 'Ticket update';
    const body = data.window ? `${baseBody} (Window ${data.window})` : baseBody;
    const title = data.ticketNumber ? `MaSaRi · ${data.ticketNumber}` : 'MaSaRi';
    const targetLink = `/ticket-status?ticket=${encodeURIComponent(data.ticketId)}&biz=${encodeURIComponent(
      data.businessId
    )}${data.ticketNumber ? `&code=${encodeURIComponent(data.ticketNumber)}` : ''}`;

    const response = await messaging.sendEachForMulticast({
      tokens: tokens.map((t) => t.token),
      notification: { title, body },
      data: {
        notificationId: event.params.notificationId,
        businessId: data.businessId,
        ticketId: data.ticketId,
        type: data.type,
        title,
        body,
        url: targetLink,
      },
      webpush: {
        notification: {
          tag: `${data.businessId}_${event.params.notificationId}`,
          renotify: true,
        },
        fcmOptions: {
          link: targetLink,
        },
      },
    });

    // Clean up expired or unregistered tokens automatically
    const staleDeletes: Promise<FirebaseFirestore.WriteResult>[] = [];
    response.responses.forEach((resp, idx) => {
      if (!resp.success) {
        const code = resp.error?.code || '';
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          staleDeletes.push(
            db
              .collection('users')
              .doc(data.customerId!)
              .collection('fcmTokens')
              .doc(tokens[idx].id)
              .delete()
          );
        }
      }
    });

    await Promise.all([
      ...staleDeletes,
      after.ref.update({
        pushSent: true,
        updatedAt: FieldValue.serverTimestamp(),
      }),
    ]);
  }
);

