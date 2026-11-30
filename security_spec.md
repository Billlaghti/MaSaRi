# MaSaRi Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default-Deny Catch-All**: Every undefined collection/document path in Firestore denies all reads and writes.
2. **Identity Integrity & No Mandatory Verification on Basic Signup**:
   - A user document `/users/{userId}` can only be created when `isSignedIn()`, `userId == request.auth.uid`, `uid == request.auth.uid`, `createdAt == request.time`, and `updatedAt == request.time`.
   - New accounts can register and use basic queue/ticket features immediately without mandatory email verification.
3. **Anti-Privilege Escalation & Atomic Business Creation Guard**:
   - Client user creation on `/users/{userId}` can assign `role == 'customer'`, OR `role == 'admin'` strictly when atomically creating a **brand-new** non-default business (`businessId != 'biz_masari_default'`, `!exists(/businesses/{businessId})`, `existsAfter(/businesses/{businessId})`, and `getAfter(...).ownerUid == request.auth.uid`) alongside its matching `/companyUsernames/{code}` and initial owner `/members/{uid}`.
   - Client registration can never target `'biz_masari_default'` or an existing business; default system administrator access to `'biz_masari_default'` requires server-side provisioning (`scripts/provision-default-accounts.mjs` / Admin SDK).
   - Users can never change `role` or `businessId` on `/users/{userId}` after creation.
   - Only a verified business `ownerUid` can add or remove other `/businesses/{businessId}/members/{memberId}` records.
4. **Email Verification Anti-Spoofing & Selective Gating**:
   - `/users/{userId}/private/info.emailVerified` MUST match `request.auth.token.email_verified == true` so users cannot manually mark themselves verified.
   - Sensitive post-creation operations (such as changing `@companyUsername`, deleting a `/companyUsernames/{code}` reservation, or managing additional staff members) enforce `request.auth.token.email_verified == true`.
5. **Username Lookup Protection**:
   - `/usernames/{username}` supports single-document `get` for username-to-email sign-in resolution and strictly disables `list` (`allow list: if false`) to prevent user/email scraping.
6. **Business-Level Isolation**:
   - Branches, queues, tickets, and notifications under `/businesses/{businessId}` are isolated per business.
   - Only members (`ownerUid` or `/members/{uid}`) of `{businessId}` can manage branches, queues, or perform staff ticket operations (`callNext`, `recall`, `startServing`, `skip`, `complete`, `move`, `setPriority`, `walkin`).
   - Customers from Business A cannot read or mutate tickets or notifications private to Business B's other customers.
7. **Ticket Integrity & Terminal Locking**:
   - An online customer creating a ticket MUST set `customerId == request.auth.uid`, `createdBy == request.auth.uid`, `status == 'waiting'`, `priority == false`, `source == 'online'`, and the target queue must exist and be `open` and `enabled`.
   - Customers can ONLY update their own ticket to cancel it (`status: 'cancelled'`) while it is `'waiting'` or `'called'`; they can never set `'serving'`, `'completed'`, `'priority'`, or `'window'`.
8. **PII Isolation**:
   - User emails, phones, and FCM tokens live in `/users/{userId}/private/{docId}` and `/users/{userId}/fcmTokens/{tokenId}` readable/writable strictly by `request.auth.uid == userId`.
   - Public lookup collections (`/ticketCodes/{code}`, `/businesses/{businessId}/publicDisplay/{queueId}`) contain zero PII and disallow `list` queries on `/ticketCodes`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Write**: Create `/businesses/biz_1/tickets/tk_1` with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Self-Role Escalation (Create)**: Customer creates `/users/{uid}` with `{ role: 'admin', businessId: 'biz_1' }` without `token.role == 'admin'` -> `PERMISSION_DENIED`.
3. **Self-Role Escalation (Update)**: Customer updates `/users/{uid}` setting `{ role: 'admin', businessId: 'biz_other' }` -> `PERMISSION_DENIED`.
4. **Email Verification Spoofing**: Unverified user writes `/users/{uid}/private/info` with `{ emailVerified: true }` -> `PERMISSION_DENIED`.
5. **Username Enumeration**: Attacker runs `list` on `/usernames` -> `PERMISSION_DENIED`.
6. **Cross-Tenant Branch Mutation**: Admin of `biz_A` attempts to create/update `/businesses/biz_B/branches/br_1` -> `PERMISSION_DENIED`.
7. **Customer Priority Spoofing**: Customer creates a ticket with `{ priority: true, status: 'called' }` -> `PERMISSION_DENIED`.
8. **Customer Ticket Hijack**: Customer A attempts to read or cancel Customer B's ticket `/businesses/biz_1/tickets/tk_B` -> `PERMISSION_DENIED`.
9. **Shadow / Ghost Field Injection**: User creates or updates a ticket including an unlisted field `{ isAdminOverride: true }` -> `PERMISSION_DENIED`.
10. **Unverified Sensitive Company Username Change**: Unverified admin tries to update `companyUsername` on `/businesses/{bizId}` or create `/companyUsernames/{code}` -> `PERMISSION_DENIED`.
11. **PII Snooping & Ticket Code Scraping**: Authenticated User A attempts `get` on `/users/user_B/private/info` or `list` on `/ticketCodes` -> `PERMISSION_DENIED`.
12. **Client Timestamp / Resource Exhaustion**: User creates a branch with `name` of 5,000 characters or forged `createdAt` timestamp != `request.time` -> `PERMISSION_DENIED`.
