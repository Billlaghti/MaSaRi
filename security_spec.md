# MaSaRi Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default-Deny Catch-All**: Every undefined collection/document path in Firestore denies all reads and writes.
2. **Identity Integrity**: A user document `/users/{userId}` can only be created when `userId == request.auth.uid`, `uid == request.auth.uid`, and `email_verified == true`.
3. **Anti-Privilege Escalation**:
   - Users can never change `role` or `businessId` on `/users/{userId}` after creation.
   - A user creating `/users/{userId}` with `role == 'admin'` MUST atomically own the referenced `/businesses/{businessId}` (`ownerUid == request.auth.uid`), preventing anyone from attaching themselves to an existing business.
   - Only a business's `ownerUid` can add or remove `/businesses/{businessId}/members/{memberId}` records.
4. **Business-Level Isolation**:
   - Branches, queues, tickets, and notifications under `/businesses/{businessId}` are isolated per business.
   - Only verified members (`ownerUid` or `/members/{uid}`) of `{businessId}` can manage branches, queues, or perform staff ticket operations (`callNext`, `recall`, `startServing`, `skip`, `complete`, `move`, `setPriority`, `walkin`).
   - Customers from Business A cannot read or mutate tickets, queues, or notifications private to Business B's other customers.
5. **Ticket Integrity & Terminal Locking**:
   - An online customer creating a ticket MUST set `customerId == request.auth.uid`, `createdBy == request.auth.uid`, `status == 'waiting'`, `priority == false`, `source == 'online'`, and the target queue must exist and be `open` and `enabled`.
   - Customers can ONLY update their own ticket to cancel it (`status: 'cancelled'`) while it is `'waiting'` or `'called'`; they can never set `'serving'`, `'completed'`, `'priority'`, or `'window'`.
   - Once a ticket reaches a terminal state (`'completed'` or `'cancelled'`), non-admin updates are strictly rejected.
6. **PII Isolation**:
   - User emails, phones, and FCM tokens live in `/users/{userId}/private/{docId}` and `/users/{userId}/fcmTokens/{tokenId}` readable/writable strictly by `request.auth.uid == userId`.
   - Public lookup collections (`/ticketCodes/{code}`, `/businesses/{businessId}/publicDisplay/{queueId}`) contain zero PII and disallow `list` queries on `/ticketCodes`.
7. **Temporal & Schema Integrity**:
   - `createdAt` and `updatedAt` MUST match `request.time`.
   - Immutable fields (`ownerUid`, `businessMode`, `businessId`, `createdAt`, `createdBy`) cannot be altered on update.
   - All string fields enforce explicit `.size()` bounds and IDs enforce `^[a-zA-Z0-9_\\-]+$`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Write**: Create `/businesses/biz_1/tickets/tk_1` with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Self-Role Escalation**: Customer updates `/users/{uid}` setting `{ role: 'admin', businessId: 'biz_other' }` -> `PERMISSION_DENIED`.
3. **Cross-Tenant Admin Attach**: Attacker creates `/users/{attackerUid}` with `{ role: 'admin', businessId: 'biz_victim' }` where `biz_victim.ownerUid != attackerUid` -> `PERMISSION_DENIED`.
4. **Cross-Tenant Branch Mutation**: Admin of `biz_A` attempts to create/update `/businesses/biz_B/branches/br_1` -> `PERMISSION_DENIED`.
5. **Customer Priority Spoofing**: Customer creates a ticket with `{ priority: true, status: 'called' }` -> `PERMISSION_DENIED`.
6. **Customer Ticket Hijack**: Customer A attempts to read or cancel Customer B's ticket `/businesses/biz_1/tickets/tk_B` -> `PERMISSION_DENIED`.
7. **Shadow / Ghost Field Injection**: User creates or updates a ticket including an unlisted field `{ isAdminOverride: true }` -> `PERMISSION_DENIED`.
8. **Terminal State Tampering**: Customer updates a `'completed'` ticket back to `'waiting'` -> `PERMISSION_DENIED`.
9. **Business Mode Tampering**: Business owner updates `/businesses/{bizId}` changing `businessMode` from `'queue'` to `'orders'` -> `PERMISSION_DENIED`.
10. **PII Snooping**: Authenticated User A attempts `get` on `/users/user_B/private/info` or `/users/user_B/fcmTokens/tok_1` -> `PERMISSION_DENIED`.
11. **Ticket Code Enumeration**: User attempts `list` on `/ticketCodes` -> `PERMISSION_DENIED`.
12. **Client Timestamp / Resource Exhaustion**: User creates a branch with `name` of 5,000 characters or forged `createdAt` timestamp != `request.time` -> `PERMISSION_DENIED`.
