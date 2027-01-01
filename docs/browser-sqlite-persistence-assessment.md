# Smart Ledger — Browser SQLite Persistence Assessment

**Assessment date:** 2027-01-01  
**Status:** Architecture recommendation; no runtime selected or integrated  
**Target:** GitHub Pages PWA used on desktop browsers and iOS Safari

## Executive recommendation

Do not use sql.js in-memory plus localStorage export as the authoritative store. It requires explicit whole-database persistence and is vulnerable to losing recent writes if the page closes before export.

Evaluate the official SQLite WASM distribution with its OPFS-backed VFS as the primary browser database candidate. The OPFS database remains local to the browser origin and is not the OneDrive sync file. OneDrive receives only encrypted immutable batches and snapshots.

For GitHub Pages, prefer an OPFS VFS option that does not require custom COOP/COEP response headers. The SQLite WASM documentation identifies `opfs-sahpool` as the choice when COOP/COEP cannot be configured or performance is preferred over multi-tab concurrency. GitHub Pages does not provide a general per-response-header configuration for this static site, so do not design around SharedArrayBuffer being available.

## Findings from SQLite and MDN documentation

### OPFS characteristics
- OPFS is origin-private, available only in secure contexts, and intended for high-performance origin-scoped file storage.
- OPFS access is available in Web Workers; synchronous access handles are not available on the main UI thread.
- OPFS is subject to browser storage quota and can be removed if the user clears site data.
- Browser storage persistence is not equivalent to a user-visible backup. The application must offer export/backup and recovery.

References:
- https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system
- https://sqlite.org/wasm/doc/tip/persistence.md

### SQLite WASM VFS choices
SQLite's official WASM persistence guide distinguishes:
- `opfs`: supports concurrency patterns but requires the OPFS worker architecture and SharedArrayBuffer/COOP/COEP for transparent coordination in relevant configurations.
- `opfs-wl`: an alternative for multi-tab concurrency with its own constraints.
- `opfs-sahpool`: recommended by SQLite when COOP/COEP headers cannot be set or when performance is prioritised over concurrency.

The same guide notes:
- The current `opfs` VFS is incompatible with Safari versions below 17 because of a browser storage bug.
- OPFS synchronous access handles lock the file; a second handle cannot simply open the same database concurrently.
- Browser environments should not be treated like desktop database servers with unrestricted multi-process concurrency.

Reference: https://sqlite.org/wasm/doc/tip/persistence.md

## Proposed runtime architecture

1. Load SQLite WASM inside one dedicated database Worker.
2. Use OPFS `opfs-sahpool` as the first candidate and verify it on current desktop Chrome/Edge and iOS Safari.
3. Keep a single writer/worker per app origin and coordinate tabs using a Web Locks API lease or a BroadcastChannel-based owner election plus a hard timeout. The chosen lock method must be tested on iOS PWA lifecycle transitions.
4. If OPFS is unavailable, do not silently fall back to localStorage for real data. Show a clear unsupported-storage state and offer a deliberate encrypted backup/export or a separately validated fallback implementation.
5. Keep SQLite data in OPFS only. Do not point OneDrive sync at the live database file.
6. Use a transactional outbox: every business-data write and its sync event commit in the same SQLite transaction.
7. Provide explicit full backup/restore and verify the database integrity after restore.

## Important limitation

OPFS data is tied to the browser origin and browser profile. It is not automatically shared between Safari and Edge, between different devices, or between different app origins. That is why encrypted change packages remain necessary for cross-device sync.

Clearing browser site data can remove the OPFS database. The user must have a current backup or successful remote sync before clearing site data or uninstalling/resetting the browser.

## Acceptance tests before selecting the runtime

- Create, update and delete synthetic transactions; close/reopen browser and verify persistence.
- Test reload during an active write and abrupt tab termination.
- Test two tabs attempting to open the database; ensure one writer is elected and no corruption occurs.
- Test sleep/wake and iOS PWA background/foreground transitions.
- Test storage quota exhaustion and simulated I/O failure; no silent data loss.
- Test OPFS unsupported/unavailable behaviour; no fallback to localStorage for real records.
- Test export, import and SQLite integrity checks.
- Test iOS Safari PWA and desktop Edge/Chrome using the same application origin.
- Verify the DB worker can be restarted without losing committed transactions.

## Decision

Use official SQLite WASM + OPFS as the leading candidate, with `opfs-sahpool` evaluated first. Do not integrate it into the live preview until the browser matrix and failure tests pass. Keep the OneDrive adapter separate: local SQLite persistence and cloud delta sync are independent layers.
