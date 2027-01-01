# Smart Ledger — OneDrive Phase 0 Feasibility Findings

**Assessment date:** 2027-01-01  
**Status:** Research complete; live proof of concept not yet run  
**Environment:** Public GitHub Pages SPA; owner's personal Microsoft account; synthetic data only

## Executive finding

The owner-only OneDrive sync design is technically plausible, but it is **not yet cleared for implementation**.

The preferred least-privilege Graph permission, `Files.ReadWrite.AppFolder`, is currently labelled **Preview** for delegated access in Microsoft's permissions reference. It is available for consent with personal Microsoft accounts, but this preview status is a production-readiness blocker for a financial-data application.

The alternative delegated permission `Files.ReadWrite` is available for personal Microsoft accounts, but grants broad access to all files the signed-in user can access. It is not an acceptable automatic fallback for Smart Ledger.

Therefore:
- Do not register or configure the production app using broad `Files.ReadWrite` merely to make the prototype work.
- Do not request or store any Microsoft token in the public repository.
- Do not connect or modify the owner's real OneDrive during this research-only phase.
- Revisit when the delegated App Folder permission is generally available, or if Microsoft provides another stable least-privilege option suitable for personal OneDrive.

## Official Microsoft documentation reviewed

### 1. App Folder

Microsoft Graph's App Folder documentation says the app folder is accessed through `GET /me/drive/special/approot` and is limited to the app's dedicated folder. The folder is created under `Apps/{application name}`. The documentation describes both delegated and application-only patterns.

Reference: https://learn.microsoft.com/en-us/graph/onedrive-sharepoint-appfolder

### 2. Permission status

The current Microsoft Graph permissions reference lists:

- `Files.ReadWrite.AppFolder` delegated: **Preview**; full access to the application's folder.
- `Files.ReadWrite.AppFolder` application: app-only access; admin consent required.
- `Files.ReadWrite` delegated for personal Microsoft accounts: available, but full read/write access to all files the signed-in user can access.

This means personal-account support exists, but the narrow delegated App Folder permission is not currently marked generally available.

Reference: https://learn.microsoft.com/en-us/graph/permissions-reference

### 3. SPA authentication

Microsoft recommends authorization-code flow with PKCE for browser SPAs; no client secret is used or safely storable in the browser. The redirect URI must be registered as SPA.

References:
- https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow
- https://learn.microsoft.com/en-us/entra/identity-platform/reference-third-party-cookies-spas

### 4. Token lifetime and reauthentication

Microsoft documents a 24-hour refresh-token lifetime for tokens issued to SPA redirect URIs. The app must be prepared to rerun authorization-code flow through a top-level navigation or popup. This often does not require the user to re-enter credentials if the Microsoft sign-in session remains active, but the app must handle interactive reauthentication and revocation.

References:
- https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens
- https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow

### 5. Upload and concurrency

Graph supports direct upload/replacement for files up to 250 MB in one request. DriveItem metadata updates support `If-Match` with eTag/cTag and return `412 Precondition Failed` when the supplied tag no longer matches. This supports conditional metadata updates, but does not by itself prove that every content-upload path has the desired atomic compare-and-swap semantics. The exact manifest update sequence must be tested before relying on it.

References:
- https://learn.microsoft.com/en-us/graph/api/driveitem-put-content?view=graph-rest-1.0
- https://learn.microsoft.com/en-us/onedrive/developer/rest-api/api/driveitem_update

## Phase 0 test plan (blocked pending permission decision)

When a stable least-privilege permission is available, use a dedicated test app registration and synthetic test data only.

1. Register an app that supports personal Microsoft accounts and add the actual GitHub Pages SPA redirect URI.
2. Request only the least-privilege app-folder delegated scope.
3. Use MSAL authorization-code flow with PKCE.
4. Verify consent, token acquisition, expiry, revocation and reconnect behaviour.
5. Create/read/list/update/delete synthetic files only inside the app folder.
6. Verify ETag/If-Match behaviour for concurrent manifest updates; verify whether content replacement supports conditional writes for the chosen API.
7. Test on desktop Edge/Chrome and iOS Safari/PWA.
8. Verify offline queue behaviour, interruption recovery and OneDrive unavailable handling.
9. Remove test data and revoke consent after test completion if the app registration is discarded.

## Current go/no-go

| Item | Finding | Gate |
|---|---|---|
| Personal Microsoft account sign-in | Supported by Microsoft identity platform | Proceed in test only |
| SPA auth-code + PKCE | Supported | Proceed in test only |
| App Folder delegated permission | Preview | **Blocked for production** |
| Broad delegated Files.ReadWrite fallback | Available but overly broad | **Rejected by default** |
| 24-hour SPA refresh-token lifecycle | Requires robust reauthentication | Must test |
| File upload | Supported | Test |
| ETag conditional metadata update | Supported | Test exact protocol |
| Live OneDrive access | Not performed | No data changed |

## Decision

**Do not begin production OneDrive sync implementation yet.** Keep the design PR open as draft. Continue with implementation-independent protocol work (SQLite change-log design, package format, cryptographic test vectors, import/export validation) using synthetic fixtures, while keeping the OneDrive adapter behind an interface.

The OneDrive adapter remains disabled until the delegated app-folder permission is stable for personal Microsoft accounts and the Phase 0 tests pass. Do not broaden access to the entire OneDrive as a workaround without a separate explicit owner decision.
