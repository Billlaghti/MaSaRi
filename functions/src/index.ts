import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';

const DATABASE_ID = 'ai-studio-ef0d3dab-49a4-4f35-b5d1-0ff7fea0119d';

if (!getApps().length) {
  initializeApp();
}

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

    const response = await messaging.sendEachForMulticast({
      tokens: tokens.map((t) => t.token),
      notification: { title, body },
      data: {
        businessId: data.businessId,
        ticketId: data.ticketId,
        type: data.type,
        title,
        body,
      },
      webpush: {
        fcmOptions: {
          link: `/ticket-status?ticket=${encodeURIComponent(data.ticketId)}&biz=${encodeURIComponent(
            data.businessId
          )}`,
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
