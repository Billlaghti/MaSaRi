# MaSaRi — Smart Queue Management & Digital Ticketing Platform

MaSaRi is a multi-tenant bilingual (**English / Arabic with full RTL**) queue management and digital ticketing platform featuring QR tickets, live queue displays, atomic ticket numbering, Google Authentication, Cloud Firestore persistence, and real-time notifications + Web Push.

---

## Key Features

- **Multi-Tenant Business Workspace**:
  - Unique 1–3 character **Company Username** registry (`/companyUsernames/{code}`)
  - Branch management (create, edit, enable/disable, delete, bilingual EN/AR names)
  - Queue configuration (prefix, average service time, max queue size, pause/resume, enable/disable)
- **Live Queue Operations**:
  - Call next ticket with counter/window assignment
  - Priority flag toggling, move between queues, recall, skip, start serving, complete, and cancel
  - Real-time **Public Display** TV view (`/display?biz=...&queue=...`) using zero-PII snapshots
  - Walk-in ticket generator (`/create-ticket`) and walk-in ticket history (`/ticket-history`)
  - Reports & analytics (`/reports`) with Daily, Weekly, Monthly, and 24h Peak Hours charts
- **Customer & Guest Experience**:
  - Business search by name or `@companyUsername` (`/join`)
  - Customer account dashboard (`/customer-dashboard`) tracking active ticket position, ETA, history, and activity
  - On-device **QR code generation & camera scanning** (`qrcode.ts` + `jsqr`)
  - **58mm / 80mm thermal ticket printing** CSS layout
  - **Temporary Ticket Sessions** (`/enter-code`) for guests checking a ticket code without exposing PII
- **Authentication, Security & Real-Time Notifications**:
  - **Firebase Google Sign-In** (`signInWithPopup`) with automatic first-time role onboarding (`/register`)
  - Hardened **Firestore Security Rules** (`firestore.rules`) with default-deny fallback, immutable roles, and tenant isolation
  - **Deduplicated notification stream** (`/businesses/{bizId}/notifications/{ticketId}_{type}`) with in-app drawer, audio chime, browser foreground FCM notifications, background Service Worker (`public/firebase-messaging-sw.js`), and Cloud Functions push dispatcher (`functions/src/index.ts`)

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, React Router DOM
- **Styling**: Custom Silver / Graphite Glass Design System (`src/styles/tokens.css`, `src/styles/components.css`) + Tailwind CSS v4 + RTL/Arabic typography (`Inter`, `Noto Sans Arabic`, `Material Symbols Rounded`)
- **Backend / BaaS**: Firebase Authentication (Google Provider), Cloud Firestore, Firebase Cloud Messaging (FCM), Firebase Hosting, Firebase Cloud Functions v2
- **QR Utilities**: On-device QR encoder (`src/utils/qrcode.js`) + `jsqr` scanner
- **Testing & Quality**: Vitest, TypeScript (`tsc --noEmit`), ESLint + `@firebase/eslint-plugin-security-rules`
- **CI/CD**: GitHub Actions (`.github/workflows/firebase-hosting-pull-request.yml`, `.github/workflows/firebase-hosting-merge.yml`)

---

## Project Structure

```text
MaSaRi/
├── .github/workflows/
│   ├── firebase-hosting-merge.yml        # CI checks + live Firebase Hosting deploy on push to main
│   └── firebase-hosting-pull-request.yml # CI checks + PR preview channel deploy
├── functions/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/index.ts                      # Cloud Function FCM push dispatcher + token cleanup
├── public/
│   ├── firebase-config.json              # Public web config consumed by messaging service worker
│   └── firebase-messaging-sw.js          # Background FCM Web Push service worker
├── src/
│   ├── components/
│   │   ├── common/                       # ErrorBoundary, ProtectedRoute, NotificationsDrawer
│   │   ├── qr/                           # QrScannerModal, TicketQrCanvas
│   │   └── ui/                           # ToastProvider, DialogProvider
│   ├── context/                          # AuthContext, I18nContext, ThemeContext
│   ├── firebase/                         # Firebase SDK initialization & error wrapper
│   ├── i18n/                             # English / Arabic dictionary
│   ├── layouts/                          # AdminLayout (topbar + responsive sidebar)
│   ├── pages/                            # Landing, Login, Register, Customer & Admin views
│   ├── services/                         # authService, businessService, queueService, notificationService, messagingService
│   ├── styles/                           # Silver / Graphite Glass CSS tokens & component styles
│   ├── tests/                            # Vitest unit tests
│   ├── types/                            # Domain models & schema validation constants
│   ├── utils/                            # Formatting, audio chime, QR payload/canvas helpers, session helper
│   ├── App.tsx                           # Router & role guards
│   ├── index.css
│   └── main.tsx
├── firebase-applet-config.json           # Provisioned Firebase project & database configuration
├── firebase-blueprint.json               # Canonical Firestore schema specification
├── firebase.json                         # Hosting, Firestore rules/indexes, and Functions configuration
├── firestore.rules                       # Hardened Firestore security rules
├── firestore.rules.test.ts               # Security rules invariant tests
├── firestore.indexes.json                # Composite Firestore indexes
├── eslint.config.js                      # ESLint security rules lint config
└── package.json
```

---

## Getting Started

### 1. Install Dependencies

```bash
npm install
```

(Optional, for Cloud Functions:)

```bash
cd functions && npm install
```

### 2. Environment Variables

Copy `.env.example` to `.env` and set optional Web Push VAPID key if enabling background FCM push notifications:

```env
VITE_FIREBASE_VAPID_KEY="YOUR_WEB_PUSH_VAPID_KEY"
```

### 3. Run Development Server

```bash
npm run dev
```

The Vite development server listens on port `3000`.

### 4. Verify & Test

```bash
npm run lint         # TypeScript check (tsc --noEmit)
npm run lint:rules   # Validate firestore.rules with @firebase/eslint-plugin-security-rules
npm test             # Run Vitest unit and rules tests
npm run build        # Build production assets into dist/
```

---

## Firebase Setup, Authentication & Default Accounts

1. **Firebase Console Configuration**:
   - Project ID: `gen-lang-client-0737037315`
   - Firestore Database ID: `ai-studio-ef0d3dab-49a4-4f35-b5d1-0ff7fea0119d`
   - Under **Authentication → Sign-in method**, ensure both **Email/Password** and **Google** providers are enabled.
   - Under **Authentication → Settings → Authorized domains**, add all preview and production domains (e.g., `masari.billlaghti.workers.dev`).
   - Under **Authentication → Settings → Password policy**, set **Minimum password length** to `5` if provisioning the literal default `"admin"` password.
   - To enable Web Push (`VITE_FIREBASE_VAPID_KEY`), generate a Web Push certificate key pair under **Project Settings → Cloud Messaging → Web configuration**.

2. **Provisioning Default Firebase Accounts (`admin` / `customer`)**:
   Default development/test accounts are never hardcoded in client JavaScript. Run the idempotent server-side provisioning script with Application Default Credentials:
   ```bash
   cd functions && npm install && cd ..
   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json npm run provision:defaults
   ```
   *(Or after `gcloud auth application-default login`, run `npm run provision:defaults`.)*
   This idempotently creates/reuses real Firebase Auth users, sets Firebase Custom Claims (`role: "admin"` with `businessId: "biz_masari_default"` for `admin`, and `role: "customer"` for `customer`), populates `/usernames/*`, `/users/*`, `/users/*/private/info`, and seeds the default MaSaRi business/branch/queue.

3. **Deploy Rules, Indexes, Hosting & Functions**:
   ```bash
   firebase login
   firebase deploy --only firestore:rules,firestore:indexes,hosting
   # Deploying Cloud Functions requires Firebase Blaze plan:
   firebase deploy --only functions
   ```

4. **GitHub Actions Secrets**:
   Add the following repository secrets in **GitHub → Settings → Secrets and variables → Actions**:
   - `FIREBASE_SERVICE_ACCOUNT_GEN_LANG_CLIENT_0737037315`: Firebase Hosting deploy service account JSON (generated via `firebase init hosting:github`).
   - `VITE_FIREBASE_VAPID_KEY` *(optional)*: Your Web Push VAPID key.

