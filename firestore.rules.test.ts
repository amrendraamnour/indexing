/**
 * Security Rules Verification Suite (Phase 0 TDD Specification)
 * Verifies all 12 "Dirty Dozen" adversarial payloads against firestore.rules.
 *
 * Designed for use with @firebase/rules-unit-testing against the local Firestore Emulator.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: 'indexingRecords' | 'userSettings';
  docId: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email_verified: boolean } | null;
  existingDoc?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read of indexing record',
    collection: 'indexingRecords',
    docId: 'rec_001',
    operation: 'get',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email user creating indexing record',
    collection: 'indexingRecords',
    docId: 'rec_002',
    operation: 'create',
    auth: { uid: 'user_a', email_verified: false },
    payload: {
      ownerId: 'user_a',
      url: 'https://example.com/post-1',
      type: 'URL_UPDATED',
      status: 'PENDING',
      indexStatus: 'UNKNOWN',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Identity spoofing: ownerId does not match request.auth.uid',
    collection: 'indexingRecords',
    docId: 'rec_003',
    operation: 'create',
    auth: { uid: 'attacker_uid', email_verified: true },
    payload: {
      ownerId: 'victim_uid',
      url: 'https://example.com/post-1',
      type: 'URL_UPDATED',
      status: 'PENDING',
      indexStatus: 'UNKNOWN',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Cross-user read of another user indexing record',
    collection: 'indexingRecords',
    docId: 'rec_004',
    operation: 'get',
    auth: { uid: 'attacker_uid', email_verified: true },
    existingDoc: { ownerId: 'victim_uid', url: 'https://example.com/private' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Blanket list query scraping all indexingRecords without owner filter',
    collection: 'indexingRecords',
    docId: '',
    operation: 'list',
    auth: { uid: 'attacker_uid', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow field injection with unauthorized ghost key',
    collection: 'indexingRecords',
    docId: 'rec_006',
    operation: 'create',
    auth: { uid: 'user_a', email_verified: true },
    payload: {
      ownerId: 'user_a',
      url: 'https://example.com/post-1',
      type: 'URL_UPDATED',
      status: 'PENDING',
      indexStatus: 'UNKNOWN',
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Forged client timestamp instead of server request.time',
    collection: 'indexingRecords',
    docId: 'rec_007',
    operation: 'create',
    auth: { uid: 'user_a', email_verified: true },
    payload: {
      ownerId: 'user_a',
      url: 'https://example.com/post-1',
      type: 'URL_UPDATED',
      status: 'PENDING',
      indexStatus: 'UNKNOWN',
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Immutable url and ownerId mutation on update',
    collection: 'indexingRecords',
    docId: 'rec_008',
    operation: 'update',
    auth: { uid: 'user_a', email_verified: true },
    existingDoc: {
      ownerId: 'user_a',
      url: 'https://example.com/original',
      type: 'URL_UPDATED',
      status: 'PENDING',
      indexStatus: 'UNKNOWN',
    },
    payload: {
      url: 'https://evil.example/hijacked',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Value poisoning: oversized apiMessage exceeding 1000 characters',
    collection: 'indexingRecords',
    docId: 'rec_009',
    operation: 'update',
    auth: { uid: 'user_a', email_verified: true },
    payload: {
      status: 'FAILED',
      apiMessage: 'A'.repeat(5000),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Invalid javascript: URL scheme and unknown status enum',
    collection: 'indexingRecords',
    docId: 'rec_010',
    operation: 'create',
    auth: { uid: 'user_a', email_verified: true },
    payload: {
      ownerId: 'user_a',
      url: 'javascript:alert(1)',
      type: 'URL_UPDATED',
      status: 'HACKED',
      indexStatus: 'UNKNOWN',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Document ID poisoning with disallowed characters',
    collection: 'indexingRecords',
    docId: 'bad..id!$$$',
    operation: 'create',
    auth: { uid: 'user_a', email_verified: true },
    payload: {
      ownerId: 'user_a',
      url: 'https://example.com/post-1',
      type: 'URL_UPDATED',
      status: 'PENDING',
      indexStatus: 'UNKNOWN',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Cross-user access and collection list on userSettings',
    collection: 'userSettings',
    docId: 'victim_uid',
    operation: 'get',
    auth: { uid: 'attacker_uid', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];
