# Security Specification — IndexMaster Pro Firestore Rules

## 1. Data Invariants

1. **Default Deny**: Every unmatched path in Firestore is denied for all reads and writes.
2. **Verified Owner Isolation**: Only signed-in users with `request.auth.token.email_verified == true` may access their own `indexingRecords` or `userSettings` documents (`ownerId == request.auth.uid`).
3. **Immutable Identity & Anchor Fields**: On `indexingRecords`, `ownerId`, `url`, and `createdAt` can never be changed after creation. On `userSettings`, `ownerId` and `createdAt` can never be changed after creation, and the document ID `{userId}` must equal `request.auth.uid`.
4. **Strict Server Timestamps**: `createdAt` and `updatedAt` must equal `request.time` on creation; `updatedAt` must equal `request.time` on every update.
5. **Action-Based Updates & Strict Keys**: Every create enforces `hasAll(...)` + `hasOnly(...)`. Every update enforces `isValid[Entity](incoming())` AND `incoming().diff(existing()).affectedKeys().hasOnly(...)` for the specific action (`recordIndexingResult` or `recordInspectionResult`).
6. **Path ID & Size Hardening**: Every document ID matches `^[a-zA-Z0-9_\-]+$` (<= 128 chars), and every string field enforces explicit `.size()` bounds matching `firebase-blueprint.json`.
7. **Secure List Queries**: `allow list` on `indexingRecords` requires `isVerifiedUser() && resource.data.ownerId == request.auth.uid`. `allow list` on `userSettings` is unconditionally `false`.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Collection | Malicious Payload / Operation | Expected Result |
|---|--------------|-------------------|-------------------------------|-----------------|
| 1 | Unauthenticated Read | `/indexingRecords/{id}` | `get` with `auth == null` | `PERMISSION_DENIED` |
| 2 | Unverified Email Write | `/indexingRecords/{id}` | `create` with `email_verified: false` | `PERMISSION_DENIED` |
| 3 | Identity Spoofing | `/indexingRecords/{id}` | `create` with `ownerId: "victim-uid"` as `"attacker-uid"` | `PERMISSION_DENIED` |
| 4 | Cross-User Read | `/indexingRecords/{id}` | `get` owned by `"victim-uid"` as `"attacker-uid"` | `PERMISSION_DENIED` |
| 5 | Blanket List Scraping | `/indexingRecords` | `list` without `where('ownerId', '==', uid)` | `PERMISSION_DENIED` |
| 6 | Shadow Field Injection | `/indexingRecords/{id}` | `create` with extra ghost key `isAdmin: true` | `PERMISSION_DENIED` |
| 7 | Forged Client Timestamp | `/indexingRecords/{id}` | `create` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` | `PERMISSION_DENIED` |
| 8 | Immutable Field Tamper | `/indexingRecords/{id}` | `update` modifying `url` or `ownerId` or `createdAt` | `PERMISSION_DENIED` |
| 9 | Value Poisoning (Oversized) | `/indexingRecords/{id}` | `update` setting `apiMessage` to a 5,000-char string | `PERMISSION_DENIED` |
| 10 | Invalid Scheme / Enum | `/indexingRecords/{id}` | `create` with `url: "javascript:alert(1)"` or `status: "HACKED"` | `PERMISSION_DENIED` |
| 11 | ID Poisoning | `/indexingRecords/bad..id!` | `create` with invalid path variable ID | `PERMISSION_DENIED` |
| 12 | UserSettings List / Cross-User | `/userSettings/{victimUid}` | `list` `/userSettings` or `get`/`write` another user's settings doc | `PERMISSION_DENIED` |
