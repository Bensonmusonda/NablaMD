# Security Specification & Invariants

## 1. Data Invariants
1. **Strict Owner Isolation**: Every workspace, folder, document, plugin, and preference record under `/users/{userId}/...` can only be read, queried, created, updated, or deleted by the verified authenticated owner (`request.auth.uid == userId && request.auth.token.email_verified == true`).
2. **Relational Integrity**: A `Folder` or `Document` cannot be created without referencing an existing (or atomically created via `existsAfter`) `Workspace` owned by the same user.
3. **Immutable Identity & Timestamps**: `id`, `ownerId`, `workspaceId` (for folders/docs), and `createdAt` are immutable after creation. All `createdAt` and `updatedAt` fields must match server `request.time`.
4. **Payload Boundaries**: All document IDs match `^[a-zA-Z0-9_\-]+$` with length `<= 128`. All strings enforce strict upper size bounds to prevent storage exhaustion, and all creates/updates enforce strict key allowlists (`hasOnly`).

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Cross-User Read**: User B attempts `get` on `/users/userA/documents/doc1` -> `PERMISSION_DENIED`.
2. **Cross-User List Scrape**: User B attempts `list` on `/users/userA/documents` -> `PERMISSION_DENIED`.
3. **Unverified Email Write**: User with `email_verified: false` attempts to create a workspace -> `PERMISSION_DENIED`.
4. **Owner Spoofing**: User A creates a document with `ownerId: "userB"` -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: User A creates or updates a document adding `{ isAdmin: true }` -> `PERMISSION_DENIED`.
6. **Orphaned Document**: User A creates a document referencing a non-existent `workspaceId: "missing-ws"` -> `PERMISSION_DENIED`.
7. **ID Poisoning**: User A writes to `/users/userA/documents/../../other` or a 200-char ID -> `PERMISSION_DENIED`.
8. **Client Timestamp Tampering**: User A creates a document with a backdated `createdAt` instead of `request.time` -> `PERMISSION_DENIED`.
9. **Immutable Field Mutation**: User A updates a document changing `ownerId` or `createdAt` -> `PERMISSION_DENIED`.
10. **Oversized Content Payload**: User A writes `content` exceeding 250,000 characters -> `PERMISSION_DENIED`.
11. **Invalid Enum Injection**: User A creates a plugin with `templateType: "raw-html"` -> `PERMISSION_DENIED`.
12. **Default Catch-All Probe**: Any read/write on an undeclared collection `/admin/secrets` -> `PERMISSION_DENIED`.
