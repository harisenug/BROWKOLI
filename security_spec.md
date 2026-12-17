# Security Specification — BROWKOLI Firestore Rules

## 1. Data Invariants
1. **Portal Ownership Integrity**: Every `/portals/{portalId}` document must have `ownerId == request.auth.uid` on creation, verified email (`request.auth.token.email_verified == true`), and `ownerId` + `createdAt` + `code` are immutable after creation.
2. **Short Code Path Consistency**: `portalId` must match `incoming().code` and conform strictly to `^[a-z0-9][a-z0-9_-]{2,31}$`.
3. **No Unauthenticated Listing / Scraping**: Students may fetch a single active portal by its exact `portalId` (`get`), but `list` queries on `/portals` are strictly limited to `isSignedIn() && resource.data.ownerId == request.auth.uid`.
4. **Strict Payload Boundaries**: Every string and list has strict `.size()` bounds (`links.size() <= 25`, `schoolLogoDataUrl.size() <= 180000`, `intro.size() <= 2500`). No shadow fields allowed (`keys().hasAll(...) && keys().hasOnly(...)`).
5. **Event Audit Trail Integrity**: `/portals/{portalId}/events/{eventId}` may only be created if the parent portal exists and `isActive == true`. Events are append-only for active exam sessions; only the authenticated portal owner can `get`, `list`, or `delete` events. `update` on events is always denied.
6. **Temporal Integrity**: `createdAt` and `updatedAt` must equal `request.time`.

## 2. Dirty Dozen Payloads (Must Fail with PERMISSION_DENIED)
1. **Identity Spoofing**: Unauthenticated `create` on `/portals/uts-demo` or `create` with `ownerId: "other-uid"`.
2. **Unverified Email Write**: Authenticated user with `email_verified: false` creating a portal.
3. **Shadow / Ghost Field Injection**: Creating a portal with an extra `"isAdmin": true` or `"verified": true` key.
4. **Code Mismatch**: Creating `/portals/abc-123` where `data.code == "xyz-999"`.
5. **ID Poisoning**: Reading/writing `/portals/` with an invalid or 500-char `portalId`.
6. **Public Collection Scraping**: Running `list` on `/portals` without `ownerId == request.auth.uid` filter (or unauthenticated).
7. **Cross-Teacher Hijack**: Authenticated Teacher B updating or deleting Teacher A's portal.
8. **Immutable Field Tampering**: Portal owner trying to change `ownerId` or `createdAt` or `code` on `update`.
9. **Denial-of-Wallet Oversized Payload**: Uploading a 500KB `schoolLogoDataUrl` (> 180000) or 30 links (> 25).
10. **Inactive Portal Event Injection**: Creating an event under an inactive or non-existent portal.
11. **Student Event Snooping / Tampering**: Unauthenticated user attempting `list`/`get`/`update`/`delete` on `/portals/{portalId}/events`.
12. **Client Timestamp Forgery**: Creating a portal or event with backdated `createdAt` not equal to `request.time`.
