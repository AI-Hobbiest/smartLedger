# Smart Ledger — Encrypted Sync & Exchange Protocol

**Status:** Design proposal; not approved for production  
**Scope:** Smart Ledger first implementation  
**Decision baseline:** Local SQLite is authoritative. The owner's devices sync through the owner's personal OneDrive. Other application users exchange encrypted, signed change packages under application-managed identity and RBAC. No new repository, hosted backend, paid service, or GitHub account for end users.

## 1. Goals and non-goals

### Goals
- Keep SQLite as the authoritative working database on every device.
- Synchronise the owner's own devices automatically through the owner's OneDrive.
- Do not require other application users to have Microsoft 365, OneDrive, or GitHub accounts.
- Let other users work independently with local SQLite and exchange scoped change packages with the owner.
- Encrypt data before it is written to OneDrive or exported.
- Support incremental changes, idempotent imports, conflict detection, audit history, backup and recovery.
- Preserve the existing expense-entry workflow and repository interface.

### Explicit limitations
- No shared live multi-user database or real-time collaboration.
- No trusted server-side enforcement of application RBAC in the current static GitHub Pages architecture.
- Client-side authentication/RBAC is not a security boundary against a technically capable user who controls their browser and local files.
- No automatic sync for other users in this phase.
- No live-data migration until implementation, threat review and recovery tests pass.

## 2. Current repository baseline

The current preview is development-only:
- preview/assets/js/ledger-repository.js uses localStorage, schema version 2, and exposes LocalDevelopmentRepository.
- preview/assets/js/ledger-authz.js performs client-side role and visibility checks.
- preview/assets/js/spoc-lock.js contains a browser-side demo password verifier.
- The README explicitly warns that the preview is local-only and must not receive real financial records.

This design does not treat the current login, role checks, or localStorage as secure production controls. A separate authentication/security design is required before real financial data is enabled.

## 3. Target topology

### Owner devices
1. User opens the public Smart Ledger PWA.
2. User signs into Smart Ledger using the application's own account.
3. On first sync setup, the owner separately authorises their personal Microsoft account using Microsoft identity platform authorization-code flow with PKCE.
4. The app accesses only its designated OneDrive application folder, subject to the actual supported permission and account type confirmed in a proof of concept.
5. Local changes are committed to SQLite and a durable outbox.
6. The sync worker encrypts and uploads immutable change batches, then downloads and verifies batches from other owner devices.
7. SQLite applies verified changes transactionally.

### Other application users
1. User signs into the application using an application-managed identity.
2. User works against their own local SQLite database and assigned scope.
3. User exports a change package for the owner, or imports an owner-issued package.
4. The receiving application validates package structure, cryptographic signature, user/device enrolment, scope, schema version and replay status.
5. Import is previewed and explicitly approved; the app backs up SQLite before applying changes.

Other users never receive the owner's Microsoft access token, OneDrive folder link, or direct SQLite file.

## 4. OneDrive owner sync design

### Authentication
- Use Microsoft Authentication Library (MSAL) for browser applications and authorization-code flow with PKCE. Do not use implicit flow.
- Register the redirect URI as a Single-page application.
- No client secret is placed in JavaScript, GitHub, configuration files or the browser.
- Request the narrowest permission actually supported for the owner's account. Investigate Files.ReadWrite.AppFolder for personal OneDrive and validate its current delegated support/preview status. Do not silently fall back to broad Files.ReadWrite without a separate explicit security decision.
- Use MSAL's supported token cache; never manually export, log, sync or place access/refresh tokens in SQLite, OneDrive packages or application backups.
- Expect interactive reauthentication to be required periodically. Microsoft documents a 24-hour refresh-token lifetime for SPA redirect URIs; design a clear reconnect flow rather than assuming indefinite silent access.
- If the selected OneDrive account type does not support the required least-privilege scope, stop and reassess. Do not request broad drive permissions by default.

### Storage layout
Illustrative application-folder layout; exact folder availability and API path must be verified against the chosen personal Microsoft account:

    Apps/Smart Ledger/
      manifest/
        device-registry.enc
        current-head.enc
      changes/
        device-id/sequence-batch-id.enc
      snapshots/
        snapshot-id.enc
      recovery/
        timestamp-snapshot-id.enc

Use opaque IDs and no personal details in filenames.

### Change capture
- Each successful local write creates an immutable outbox event in the same SQLite transaction as the business-data mutation.
- Every event has: event ID (UUID), installation/device ID, monotonically increasing device sequence, schema version, entity type, entity ID, operation, base entity revision, creation time, actor ID, project/household scope, and payload.
- Deletions create tombstones; do not silently erase history.
- Events contain only fields needed to reproduce the change. Exclude tokens, passwords, encryption keys and unnecessary personal metadata.
- A local transaction and its outbox event either both commit or both roll back.

### Sync protocol
1. Read the latest manifest/head and ETag.
2. Download change batches not yet applied by this device.
3. Verify envelope, authentication tag, batch ID, device identity, sequence and schema compatibility.
4. Apply changes in a SQLite transaction with idempotency checks.
5. Upload this device's pending immutable batch.
6. Update the manifest using conditional writes/ETag (If-Match) to detect concurrent changes.
7. If the manifest changed, re-read and reconcile; never overwrite a newer manifest blindly.
8. Mark outbox events acknowledged only after the remote batch and manifest update are confirmed.
9. Keep a recoverable local backup before applying remote batches.

A device may upload its immutable batch even when another device is concurrently syncing. The manifest is an index, not the sole source of truth. If a manifest update loses a race, the client must re-read and retry safely. Do not rely on last-write-wins for business records.

### Conflict policy
- Different entities: merge automatically.
- Same entity, different fields: auto-merge only if the entity's merge policy explicitly declares fields independent and all preconditions pass.
- Same entity, same field or incompatible state transition: create a visible conflict; preserve both versions; require owner resolution.
- Financial transactions: never sum, overwrite or discard competing edits automatically.
- Deletes: tombstones win only when the delete is authorised and no later valid update supersedes it; otherwise flag conflict.
- Never use device wall-clock time as the sole ordering authority. Use per-device sequence plus causal/base revision metadata.

## 5. Cryptographic envelope

### Data encryption
- Use vetted browser-compatible cryptographic libraries or Web Crypto primitives; do not invent cryptography.
- Generate a random data-encryption key (DEK) for each package/batch or snapshot.
- Encrypt payload with AES-256-GCM using a unique 96-bit nonce per key; never reuse a nonce with the same key.
- Authenticate immutable envelope metadata as additional authenticated data (AAD): protocol version, app ID, dataset ID, batch ID, sender key ID, sequence, schema version and payload type.
- Wrap the DEK using a key-encryption key derived from an owner-held recovery secret using a memory-hard KDF (Argon2id preferred where supported, with reviewed parameters), or a separately managed device-key wrapping design. Do not derive keys from a short PIN alone.
- Keep recovery material offline and separate from OneDrive. Losing all recovery material means encrypted data may be unrecoverable; explain this clearly in setup.
- Do not store plaintext export files by default. Temporary decrypted data should be short-lived and cleared where possible.

### Integrity and sender authentication
- Encryption alone does not prove who created a package.
- Each enrolled installation/user has a signing key pair. The private signing key remains on that user's device; the owner stores the enrolled public key and its allowed scope.
- Sign the canonical package header and ciphertext. Verify the signature before decryption/import.
- Key enrolment, rotation and revocation require an owner-approved ceremony and a backup/recovery procedure.
- If reliable Ed25519 support is inconsistent across target browsers, use a vetted library with known test vectors rather than custom code.

### Important security boundary
Without a trusted backend, the app cannot independently prove that a user is entitled to a role merely because a package claims that role. Owner-side import approval and an owner-maintained public-key/scope registry are required. This improves provenance and controlled exchange but is not equivalent to server-enforced RBAC or protection against a user who controls their own browser and local files.

## 6. Manual exchange package

Suggested extension: .slx (Smart Ledger Exchange). The file is a versioned binary envelope; a canonical JSON header may describe an opaque encrypted payload.

Header fields:
- format: smartledger.exchange
- formatVersion
- applicationId
- datasetId
- packageId
- createdAt
- senderUserId
- senderDeviceId
- senderKeyId
- recipientId or owner dataset key ID
- schemaVersion
- sequenceRange
- scope (project/household identifiers; no display names)
- entityCounts
- nonce
- wrappedDek
- ciphertextHash
- signature

Import rules:
- Reject unknown mandatory format versions, malformed IDs, oversized packages, duplicate package IDs, invalid signatures, invalid authentication tags, revoked keys, out-of-scope entities and unsupported schema versions.
- Validate every entity against the recipient's current permissions and allowed transition rules.
- Display sender, scope, counts, dates and conflicts before approval.
- Import idempotently using package ID and event IDs.
- Create a timestamped SQLite backup before applying.
- Roll back the entire import transaction on any validation or database error.
- Record accepted/rejected package audit metadata without storing plaintext secrets.

## 7. SQLite schema additions (proposal)

Add protocol tables through versioned migrations; do not rewrite existing business tables until the actual schema is inspected and migration tests are written.

- sync_devices: device ID, public signing key, key ID, owner/user ID, status, enrolled/revoked timestamps.
- sync_outbox: event ID, device ID, sequence, entity type/ID, operation, base revision, payload reference, created timestamp, sync state.
- sync_inbox: event ID, source device, sequence, received timestamp, verification state, applied timestamp.
- sync_batches: batch ID, device ID, sequence range, ciphertext hash, remote item ID, acknowledgement state.
- sync_conflicts: conflict ID, entity reference, local revision, incoming revision, reason, resolution status and audit fields.
- sync_imports: package ID, sender key ID, scope, validation result, approval actor, import result and timestamps.
- sync_audit: append-only security-relevant actions (enrolment, export, import, reject, revoke, conflict resolution, restore).
- sync_meta: protocol version, local device ID, sequence counters, dataset ID and migration state.

Never store raw OAuth tokens or plaintext cryptographic recovery keys in these tables.

## 8. SQLite authority and transaction guarantees

- SQLite is the authoritative local operational database.
- Remote OneDrive files are encrypted transport/backup artifacts, not a database server.
- The browser's existing localStorage repository is not the final storage engine. A supported SQLite-in-browser implementation must be selected and tested for target browsers and PWA lifecycle behaviour before migration.
- Use one logical write transaction for each business mutation plus outbox event.
- Enable appropriate SQLite durability settings for the selected runtime; verify that the chosen WASM/OPFS implementation actually honours them.
- Do not assume a SQLite database file can be safely shared live through OneDrive file sync. Only immutable encrypted batches and snapshots are synced.
- Never let OneDrive's file-level conflict copy replace the active local database.

## 9. Recovery and retention

- Before every import and before applying a downloaded batch, create a verified SQLite backup.
- Maintain at least one recent encrypted full snapshot and a sequence of immutable delta batches.
- Periodically compact acknowledged events into a new snapshot; retain enough history to recover from a bad snapshot or delayed device.
- Restore must be a deliberate operation with a preview, a second backup of the current database and integrity checks.
- Test recovery after interrupted upload, interrupted download, browser closure, storage quota exhaustion, OneDrive conflict, expired token and device loss.
- Define retention and cleanup only after recovery tests establish safe deletion boundaries.

## 10. Threat model and known limitations

Protect against:
- Exposure of OneDrive contents to someone without the encryption key.
- Accidental package corruption and tampering.
- Duplicate/replayed package imports.
- Concurrent owner-device uploads and lost manifest updates.
- Importing records outside an enrolled user's approved scope.
- Accidental destructive restore or migration.

Not fully protected without a trusted backend:
- A malicious user modifying the public JavaScript or their local database.
- A malicious enrolled user deliberately creating misleading business events within their permitted signing key.
- Strong server-side enforcement of user/project RBAC.
- Immediate revocation against a device that is offline and retains previously downloaded plaintext or keys.
- Availability if the owner's OneDrive is unavailable, deleted or the owner revokes the app.

Mitigations: owner-controlled enrolment, per-user signing keys, least-privilege scopes, package review, explicit approval, local encryption, revocation lists distributed in subsequent packages, audit trail and independent backups.

## 11. Implementation phases and acceptance gates

### Phase 0 — Account and API proof of concept
- Confirm the owner's account is a personal Microsoft account and validate the intended app registration/account type.
- Verify delegated app-folder permission support and whether it is still preview for the target account.
- Test sign-in with MSAL PKCE from the actual GitHub Pages origin.
- Verify app-folder create/list/download/upload/delete, conditional update/ETag behaviour and token renewal/reconnect.
- Test on desktop Edge/Chrome and iOS Safari/PWA.
- Use synthetic files only.
- Stop if least-privilege access is unavailable or requires broad permissions the owner has not approved.

### Phase 1 — Protocol library and tests (no UI integration)
- Implement canonical serialization, encryption/decryption, signing/verification, schema validation and package limits.
- Add test vectors and negative tests: wrong key, changed header, altered ciphertext, invalid signature, duplicate package, revoked sender, wrong dataset, out-of-scope entity and unsupported version.
- Add fuzz/property tests for parsing and canonicalization.
- Verify deterministic idempotency and transaction rollback.

### Phase 2 — SQLite change log
- Select and validate SQLite browser runtime.
- Add migrations and transactional outbox/inbox.
- Test crash/reload, duplicate event, sequence gaps, rollback, quota errors and backup restore.
- Preserve all existing transaction/trip/budget behaviour.

### Phase 3 — Owner OneDrive sync
- Implement immutable batches, manifest/ETag compare-and-swap, retry/backoff, offline queue and reauthentication UX.
- Test two or more owner devices with concurrent edits and intermittent network.
- Test no lost writes and no silent financial-record overwrites.

### Phase 4 — Manual user exchange
- Implement owner-approved device/user enrolment and key revocation.
- Implement export/import preview, scope filtering, signature verification, audit and rollback.
- Test multiple users and projects with cross-scope attack cases.

### Release gate
Do not enable real data until all phases pass, security limitations are clearly disclosed, backup/restore is proven, and the owner explicitly approves production activation.

## 12. External technical references

- Microsoft Graph app folder: https://learn.microsoft.com/en-us/graph/onedrive-sharepoint-appfolder
- Microsoft Graph permissions reference: https://learn.microsoft.com/en-us/graph/permissions-reference
- Microsoft identity platform authorization-code flow: https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow
- Microsoft SPA third-party-cookie and refresh-token guidance: https://learn.microsoft.com/en-us/entra/identity-platform/reference-third-party-cookies-spas
- Microsoft refresh-token guidance: https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens

---
**Decision required before implementation:** approve the design, especially the owner-only OneDrive app-folder permission, key recovery model, owner approval of manual imports, and the acknowledged limitation that static-client RBAC is not a trusted security boundary.
