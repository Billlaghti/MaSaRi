#!/usr/bin/env node
/**
 * Idempotent server-side provisioning script for MaSaRi default Firebase Auth & Firestore accounts.
 *
 * Uses Firebase Admin SDK with Application Default Credentials (ADC) — NEVER commit service account
 * keys or embed secrets in the repository.
 *
 * Usage:
 *   cd functions && npm install && cd ..
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json node scripts/provision-default-accounts.mjs
 *   # OR after `gcloud auth application-default login`:
 *   node scripts/provision-default-accounts.mjs
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const require = createRequire(import.meta.url);

function loadFirebaseAdmin() {
  const candidates = [
    resolve(rootDir, 'node_modules'),
    resolve(rootDir, 'functions', 'node_modules'),
  ];
  for (const base of candidates) {
    try {
      const appMod = require(resolve(base, 'firebase-admin/app'));
      const authMod = require(resolve(base, 'firebase-admin/auth'));
      const firestoreMod = require(resolve(base, 'firebase-admin/firestore'));
      return { appMod, authMod, firestoreMod };
    } catch {
      // Try next location
    }
  }
  console.error(
    'Could not locate firebase-admin. Run `cd functions && npm install` before running this script.'
  );
  process.exit(1);
}

const config = JSON.parse(
  readFileSync(resolve(rootDir, 'firebase-applet-config.json'), 'utf8')
);

const DEFAULT_BUSINESS_ID = 'biz_masari_default';
const DEFAULT_COMPANY_CODE = 'MSR';
const DEFAULT_BRANCH_ID = 'br_masari_main';
const DEFAULT_QUEUE_ID = 'q_masari_general';

const DEFAULT_ACCOUNTS = [
  {
    username: 'admin',
    email: process.env.MASARI_ADMIN_EMAIL || 'admin@masari.app',
    password: process.env.MASARI_ADMIN_PASSWORD || 'admin',
    fullName: 'MaSaRi Administrator',
    role: 'admin',
    businessId: DEFAULT_BUSINESS_ID,
  },
  {
    username: 'customer',
    email: process.env.MASARI_CUSTOMER_EMAIL || 'customer@masari.app',
    password: process.env.MASARI_CUSTOMER_PASSWORD || 'customer',
    fullName: 'MaSaRi Customer',
    role: 'customer',
  },
];

async function main() {
  const { appMod, authMod, firestoreMod } = loadFirebaseAdmin();

  const app = appMod.getApps().length
    ? appMod.getApp()
    : appMod.initializeApp({ projectId: config.projectId });

  const adminAuth = authMod.getAuth(app);
  const db =
    config.firestoreDatabaseId && config.firestoreDatabaseId !== '(default)'
      ? firestoreMod.getFirestore(app, config.firestoreDatabaseId)
      : firestoreMod.getFirestore(app);
  const { FieldValue } = firestoreMod;

  console.log(
    `Provisioning MaSaRi default accounts on project=${config.projectId} database=${config.firestoreDatabaseId || '(default)'}`
  );

  for (const spec of DEFAULT_ACCOUNTS) {
    let user = null;
    let created = false;

    const unameSnap = await db.collection('usernames').doc(spec.username).get();
    if (unameSnap.exists) {
      const existingUid = String(unameSnap.data()?.uid || '');
      if (existingUid) {
        try {
          user = await adminAuth.getUser(existingUid);
        } catch {
          user = null;
        }
      }
    }

    if (!user) {
      try {
        user = await adminAuth.getUserByEmail(spec.email);
      } catch (err) {
        if (err?.code && err.code !== 'auth/user-not-found') {
          throw err;
        }
      }
    }

    if (!user) {
      try {
        user = await adminAuth.createUser({
          email: spec.email,
          password: spec.password,
          displayName: spec.fullName,
          emailVerified: false,
          disabled: false,
        });
        created = true;
      } catch (err) {
        if (err?.code === 'auth/invalid-password' || err?.code === 'auth/weak-password') {
          console.error(
            `\n[ERROR] Firebase rejected password for "${spec.username}" (${spec.email}): ${err.message}`
          );
          console.error(
            'Firebase Authentication requires minimum password length <= 5 to accept the literal password "admin".'
          );
          console.error(
            'Go to Firebase Console -> Authentication -> Settings -> Password policy -> set Minimum password length to 5, then re-run this script.'
          );
          process.exit(2);
        }
        throw err;
      }
    }

    const targetClaims =
      spec.role === 'admin'
        ? { role: 'admin', businessId: spec.businessId }
        : { role: 'customer' };

    const existingClaims = user.customClaims || {};
    if (
      existingClaims.role !== targetClaims.role ||
      (targetClaims.businessId && existingClaims.businessId !== targetClaims.businessId)
    ) {
      await adminAuth.setCustomUserClaims(user.uid, targetClaims);
    }

    if (spec.role === 'admin') {
      const bizRef = db.collection('businesses').doc(DEFAULT_BUSINESS_ID);
      const bizSnap = await bizRef.get();
      if (!bizSnap.exists) {
        const bizBatch = db.batch();
        bizBatch.set(db.collection('companyUsernames').doc(DEFAULT_COMPANY_CODE), {
          code: DEFAULT_COMPANY_CODE,
          businessId: DEFAULT_BUSINESS_ID,
          ownerUid: user.uid,
          createdAt: FieldValue.serverTimestamp(),
        });
        bizBatch.set(bizRef, {
          ownerUid: user.uid,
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
        bizBatch.set(bizRef.collection('members').doc(user.uid), {
          uid: user.uid,
          role: 'owner',
          fullName: spec.fullName,
          addedBy: user.uid,
          createdAt: FieldValue.serverTimestamp(),
        });
        bizBatch.set(bizRef.collection('branches').doc(DEFAULT_BRANCH_ID), {
          businessId: DEFAULT_BUSINESS_ID,
          name: 'Main Branch',
          nameAr: 'الفرع الرئيسي',
          city: 'Main City',
          address: 'Central Plaza',
          active: true,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        bizBatch.set(bizRef.collection('queues').doc(DEFAULT_QUEUE_ID), {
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
        bizBatch.set(bizRef.collection('publicDisplay').doc(DEFAULT_QUEUE_ID), {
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
        await bizBatch.commit();
      } else {
        const memberRef = bizRef.collection('members').doc(user.uid);
        const memberSnap = await memberRef.get();
        if (!memberSnap.exists) {
          await memberRef.set({
            uid: user.uid,
            role: 'owner',
            fullName: spec.fullName,
            addedBy: user.uid,
            createdAt: FieldValue.serverTimestamp(),
          });
        }
      }
    }

    const userRef = db.collection('users').doc(user.uid);
    const privRef = userRef.collection('private').doc('info');
    const [userSnap, privSnap] = await Promise.all([userRef.get(), privRef.get()]);

    const batch = db.batch();
    let dirty = false;

    if (
      !unameSnap.exists ||
      unameSnap.data()?.uid !== user.uid ||
      unameSnap.data()?.email !== (user.email || spec.email).toLowerCase()
    ) {
      batch.set(db.collection('usernames').doc(spec.username), {
        username: spec.username,
        email: (user.email || spec.email).toLowerCase(),
        uid: user.uid,
        createdAt: unameSnap.data()?.createdAt || FieldValue.serverTimestamp(),
      });
      dirty = true;
    }

    if (!userSnap.exists) {
      const profilePayload = {
        uid: user.uid,
        role: spec.role,
        username: spec.username,
        fullName: user.displayName || spec.fullName,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (spec.role === 'admin') {
        profilePayload.businessId = DEFAULT_BUSINESS_ID;
      }
      batch.set(userRef, profilePayload);
      dirty = true;
    } else {
      const data = userSnap.data() || {};
      const patch = {};
      if (data.role !== spec.role) patch.role = spec.role;
      if (!data.username) patch.username = spec.username;
      if (spec.role === 'admin' && !data.businessId) patch.businessId = DEFAULT_BUSINESS_ID;
      if (Object.keys(patch).length > 0) {
        patch.updatedAt = FieldValue.serverTimestamp();
        batch.update(userRef, patch);
        dirty = true;
      }
    }

    if (!privSnap.exists) {
      batch.set(privRef, {
        email: (user.email || spec.email).toLowerCase(),
        phone: '',
        emailVerified: Boolean(user.emailVerified),
        notificationsEnabled: true,
        soundEnabled: true,
        updatedAt: FieldValue.serverTimestamp(),
      });
      dirty = true;
    }

    if (dirty) {
      await batch.commit();
    }

    console.log(
      `[OK] ${spec.role.toUpperCase()} username="${spec.username}" email="${user.email}" uid="${user.uid}" (${created ? 'created' : 'reused/synced'})`
    );
  }

  console.log('Default accounts provisioning complete.');
}

main().catch((err) => {
  console.error('Provisioning error:', err);
  process.exit(1);
});
