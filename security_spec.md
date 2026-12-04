# Clipfy Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **User Ownership & PII Isolation**: A user document at `/users/{userId}` contains `email` (PII). Only the owner (`request.auth.uid == userId`) or a verified admin (`isAdmin()`) may read or list it.
2. **No Self-Assigned Privileges or Credits**: During `create` on `/users/{userId}`, non-admins MUST have `is_admin == false` and `credits == 10`. On `update`, non-admins cannot alter `is_admin`, `credits`, `id`, or `createdAt`.
3. **Campaign & RemixJob Ownership**: Every `/campaigns/{campaignId}`, `/remixJobs/{jobId}`, and `/activities/{activityId}` document MUST match `userId == request.auth.uid` on create and retain an immutable `userId` and `createdAt`.
4. **Terminal State Locking**: Once a `RemixJob` reaches `status == 'completed'` or `status == 'failed'`, non-admin clients cannot mutate it.
5. **Strict Key & Size Enforcement**: Every entity uses `hasAll()` + `hasOnly()` on create and `affectedKeys().hasOnly()` on update, with `.size()` bounds on every string and array.

## 2. "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Self-Admin Escalation**: `POST /users/{uid}` with `{ is_admin: true, credits: 9999 }`.
2. **Shadow Field Injection**: `POST /users/{uid}` with valid fields plus `{ shadowRole: "superadmin" }`.
3. **Credit Tampering on Update**: `PATCH /users/{uid}` by owner changing `{ credits: 500 }`.
4. **Cross-User PII Read**: Non-admin user reading `/users/{otherUid}`.
5. **Blanket Collection Scrape**: Non-admin running un-filtered `list` on `/users` or `/campaigns`.
6. **Unverified Email Write**: Token with `email_verified: false` creating `/campaigns/{id}`.
7. **ID Poisoning**: Document creation with 500-character ID or slashes/dots in path ID.
8. **Foreign Campaign Spoofing**: User A creating `/campaigns/{id}` with `userId: "userB"`.
9. **Immutable Owner Hijack**: User A updating `/campaigns/{id}` to change `userId` to `"userB"`.
10. **Client-Spoofed Timestamp**: Creating `/campaigns/{id}` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
11. **Terminal RemixJob Reopen**: Non-admin updating a `completed` RemixJob back to `rendering`.
12. **Array Bombing**: Creating a campaign with `videos` array exceeding size cap (`> 200`).
