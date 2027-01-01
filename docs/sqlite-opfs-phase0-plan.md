# Smart Ledger — SQLite / OPFS Phase 0

**Status:** isolated browser-storage preflight added; SQLite WASM integration not yet started  
**Branch:** `poc/sqlite-opfs-phase0`  
**Data:** synthetic marker only; no finance records

## Purpose

Validate the browser primitives required by the proposed SQLite WASM + OPFS design before adding a database engine to the application. The test runs outside the production app and writes only to the origin-private folder `smart-ledger-poc`.

## Included checks

Open `poc/opfs-phase0.html` from the deployed HTTPS origin or a localhost static server, then run the checks.

- Secure-context requirement and OPFS API presence.
- Browser storage quota estimate.
- OPFS access from a dedicated Web Worker.
- Synchronous access-handle write, flush and read-back.
- Close/reopen persistence of a synthetic marker.
- Exclusive handle lifecycle.

Reload the page and rerun the test. A successful close/reopen check in one run proves the file can be reopened; a successful run after a full page reload is the persistence check across page lifecycle.

## What this does not prove

- It does not run SQLite or validate SQLite's OPFS VFS.
- It does not prove crash consistency, power-loss recovery, quota-exhaustion behavior, multi-tab coordination, or backup/restore.
- It does not establish cross-browser compatibility; each target browser/device must be tested.
- OPFS is private to the site origin and browser profile. It is not a cross-device database or a user-visible backup.

## SQLite integration gate

After the primitive checks pass on desktop Edge/Chrome and iOS Safari:

1. Pin and vendor the official `@sqlite.org/sqlite-wasm` distribution; do not load a runtime dependency from a third-party CDN in production.
2. Initialize SQLite in a dedicated Worker and evaluate `opfs-sahpool` first because GitHub Pages cannot be assumed to provide COOP/COEP headers.
3. Create a disposable synthetic database; run schema creation, parameterized insert/update/delete, transaction rollback, indexed query, integrity check and close/reopen.
4. Test browser refresh, worker termination, two-tab contention, quota errors and export/restore.
5. Record exact browser versions and results before selecting a VFS or changing application storage.

## Safety boundaries

- No changes to the live application storage adapter or login/RBAC.
- No migration of localStorage records.
- No real financial data.
- No production sync or OneDrive permissions.
- No merge or deployment without explicit approval.

## References

- SQLite WASM persistence guide: https://sqlite.org/wasm/doc/tip/persistence.md
- MDN OPFS guide: https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system
