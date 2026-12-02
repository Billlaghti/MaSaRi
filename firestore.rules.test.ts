import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const rulesPath = path.resolve(__dirname, 'firestore.rules');
const rulesContent = fs.readFileSync(rulesPath, 'utf8');

describe('Firestore security rules invariants (MaSaRi)', () => {
  it('includes a global default-deny fallback rule', () => {
    expect(rulesContent).toContain('match /{document=**}');
    expect(rulesContent).toContain('allow read, write: if false;');
  });

  it('never uses wide-open allow read, write: if true', () => {
    expect(rulesContent).not.toMatch(/allow\s+(read|write)\s*:\s*if\s+true\b/);
  });

  it('prevents user enumeration, default-business admin hijacking, and role escalation on /users/{userId}', () => {
    expect(rulesContent).toContain('match /users/{userId}');
    expect(rulesContent).toContain('allow list: if false;');
    expect(rulesContent).toContain("incoming().businessId != 'biz_masari_default'");
    expect(rulesContent).toContain('!exists(/databases/$(database)/documents/businesses/$(incoming().businessId))');
    expect(rulesContent).toContain('existsAfter(/databases/$(database)/documents/businesses/$(incoming().businessId))');
    expect(rulesContent).toContain('incoming().role == existing().role');
    expect(rulesContent).toContain("incoming().get('businessId', '') == existing().get('businessId', '')");
  });

  it('isolates PII to /users/{userId}/private/info, prevents emailVerified spoofing, and blocks /usernames & /ticketCodes listing', () => {
    expect(rulesContent).toContain('match /private/{docId}');
    expect(rulesContent).toContain("docId == 'info'");
    expect(rulesContent).toContain('incoming().emailVerified == (request.auth.token.email_verified == true)');
    expect(rulesContent).toContain('match /usernames/{username}');
    expect(rulesContent).toContain('allow get: if isValidUsername(username);');
    expect(rulesContent).toContain('match /ticketCodes/{code}');
    expect(rulesContent).toContain('allow get: if isValidTicketCode(code);');
  });

  it('locks businessMode and ownerUid after business creation', () => {
    expect(rulesContent).toContain('incoming().ownerUid == existing().ownerUid');
    expect(rulesContent).toContain('incoming().businessMode == existing().businessMode');
  });

  it('restricts customer ticket updates strictly to cancelling while waiting or called', () => {
    expect(rulesContent).toContain("existing().status in ['waiting', 'called']");
    expect(rulesContent).toContain("incoming().status == 'cancelled'");
    expect(rulesContent).toContain("affectedKeys().hasOnly(['status', 'cancelledAt', 'updatedAt'])");
  });

  it('enforces email verification on sensitive identity & privilege-grant operations while keeping basic queue flow unblocked', () => {
    expect(rulesContent).toContain('request.auth.token.email_verified == true');
    expect(rulesContent).toContain('match /companyUsernames/{code}');
    expect(rulesContent).toContain('match /members/{memberId}');
  });

  it('allows idempotent notification existence checks while enforcing ticket ownership on customer notification creation', () => {
    expect(rulesContent).toContain('match /notifications/{notificationId}');
    expect(rulesContent).toContain('|| resource == null');
    expect(rulesContent).toContain("incoming().type in ['created', 'cancelled']");
    expect(rulesContent).toContain('data.customerId == request.auth.uid');
    expect(rulesContent).toContain("'pushSent'");
    expect(rulesContent).toContain("incoming().get('customerId', '') == existing().get('customerId', '')");
  });

  it('enforces queue/ticket branch integrity, immutable number/source, and terminal state locks', () => {
    expect(rulesContent).toContain(
      'incoming().branchId == existing().branchId\n                || exists(/databases/$(database)/documents/businesses/$(businessId)/branches/$(incoming().branchId))'
    );
    expect(rulesContent).toContain(
      'incoming().branchId == get(/databases/$(database)/documents/businesses/$(businessId)/queues/$(incoming().queueId)).data.branchId'
    );
    expect(rulesContent).toContain('incoming().number == existing().number');
    expect(rulesContent).toContain('incoming().source == existing().source');
    expect(rulesContent).toContain("!(existing().status in ['completed', 'cancelled'])");
  });

  it('enforces ticketCodes lookup integrity on creation, queue moves, and terminal locks', () => {
    expect(rulesContent).toContain('data.number == incoming().code');
    expect(rulesContent).toContain('data.queueId == incoming().queueId');
    expect(rulesContent).toContain('incoming().queueId == existing().queueId');
    expect(rulesContent).toContain(
      'exists(/databases/$(database)/documents/businesses/$(existing().businessId)/queues/$(incoming().queueId))'
    );
  });

  it('enforces walkin tickets start as issued without queueNumber and only assign queueNumber atomically on activation', () => {
    expect(rulesContent).toContain("incoming().source == 'walkin'");
    expect(rulesContent).toContain("incoming().status == 'issued'");
    expect(rulesContent).toContain("existing().status == 'issued'");
    expect(rulesContent).toContain('lastActivatedCode');
    expect(rulesContent).toContain("incoming().get('queueNumber', null) == existing().get('queueNumber', null)");
    expect(rulesContent).toContain(
      'getAfter(/databases/$(database)/documents/businesses/$(existing().businessId)/queues/$(existing().queueId)).data.ticketCounter == incoming().queueNumber'
    );
  });

  it('allows staff immediate walk-in waiting tickets with immutable callingCode while forbidding callingCode on customer/issued tickets', () => {
    expect(rulesContent).toContain('function isValidCallingCode(code)');
    expect(rulesContent).toContain("&& 'callingCode' in incoming()");
    expect(rulesContent).toContain('&& isValidCallingCode(incoming().callingCode)');
    expect(rulesContent).toContain("!('callingCode' in incoming())");
    expect(rulesContent).toContain("incoming().get('callingCode', '') == existing().get('callingCode', '')");
  });
});
