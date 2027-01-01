# Smart Ledger — SQLite adapter implementation plan

## Reuse decision

ProjectFlow already uses SQL.js 1.17.0 in its browser data layer. Its browser adapter opens an SQLite byte image, applies schema migrations, checks `PRAGMA integrity_check`, serializes committed writes, and persists a database image through the browser File System Access API.

Smart Ledger will reuse the same SQL.js engine/version and persistence pattern. It will not introduce a second SQLite implementation or repeat generic SQLite engine validation.

## Smart Ledger-specific requirements

- Preserve logical schema v1.2 and its existing authorization semantics.
- Store transactions, trips, tripMembers, users and budgets in SQLite.
- Keep SQL parameterized; do not build SQL from user-provided values.
- Use a single-writer queue and durable commit boundary.
- Store the SQLite file in the site's OPFS origin-private directory, not localStorage.
- Keep the database device/browser-profile scoped; it is not a multi-device sync mechanism.
- Keep the existing localStorage adapter available during the migration period.
- Take a verified export/backup before any import or migration; never overwrite unreadable source data.
- Do not enable the SQLite adapter in the live app until integration tests cover migration, CRUD, rollback, persistence, backup/restore, and compatibility with the current app's synchronous initialization path.

## Implementation sequencing

1. Add the isolated SQLite repository adapter behind a separate factory.
2. Bundle the pinned SQL.js 1.17.0 browser distribution into the GitHub Pages artifact at build time; the browser does not load it from a CDN.
3. Initialize SQLite before the application reads its snapshot.
4. On first open, back up the existing `ganathe.smartledger.dev.v1` localStorage snapshot to OPFS, verify the backup, migrate schema v1/v2 records, and verify collection counts. The original localStorage source is retained.
5. Run repository regression tests for CRUD, reopen persistence, import/merge, membership revocation, failed-write recovery, and migration backup.
6. Complete browser acceptance on Edge/Chrome and iOS Safari, including refresh, storage quota, multi-tab behavior and restore. Do not merge or deploy until browser acceptance and CI are clean.

## Important correction to the Phase 0 scope

The OPFS primitive check in PR #7 is a narrow browser capability check only. It is not a requirement to re-prove SQLite. ProjectFlow's existing SQL.js 1.17.0 browser implementation is the reuse baseline. Smart Ledger's remaining work is its own adapter integration, schema migration, and app lifecycle validation.

## Safety

The adapter is device-scoped and remains development-only. No authentication/RBAC hardening, OneDrive integration, cross-device sync, or production financial data is included.
