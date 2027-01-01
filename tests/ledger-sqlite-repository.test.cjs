"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const initSqlJs = require("sql.js");
const LedgerSqlite = require("../preview/assets/js/ledger-sqlite-repository.js");

class MemoryFileStore {
  constructor() { this.bytes = null; this.name = "memory.sqlite"; }
  async read() { return this.bytes ? new Uint8Array(this.bytes) : null; }
  async write(bytes) { this.bytes = new Uint8Array(bytes); }
  async backupLegacy(rawText) { this.backup = rawText; return "memory-backup.json"; }
}

async function open(store = new MemoryFileStore()) {
  const repo = await LedgerSqlite.open({ initSqlJs: () => initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") }), fileStore: store });
  return { repo, store };
}

test("creates a SQLite database and passes integrity check", async () => {
  const { repo } = await open();
  assert.equal(repo.getInfo().provider, "sqlite-opfs");
  assert.equal(repo.readAll().schemaVersion, 2);
  await repo.close();
});

test("persists transactions across close and reopen", async () => {
  const { repo, store } = await open();
  await repo.createTransaction({ id: "TX-1", amount: 42.5, currency: "AED", type: "Expense" });
  await repo.close();
  const reopened = await open(store);
  assert.equal(reopened.repo.readAll().transactions.length, 1);
  assert.equal(reopened.repo.readAll().transactions[0].amount, 42.5);
  await reopened.repo.close();
});

test("creates trips and trip membership records atomically", async () => {
  const { repo } = await open();
  await repo.createTrip(
    { id: "TR-1", tripName: "Test trip", currency: "AED" },
    [{ id: "TM-1", userId: "U-1", tripRole: "Organizer", membershipStatus: "Active" }],
    [{ id: "U-1", name: "Test user" }]
  );
  const snapshot = repo.readAll();
  assert.equal(snapshot.trips.length, 1);
  assert.equal(snapshot.users.length, 4);
  assert.ok(snapshot.users.some(user => user.id === "U-1"));
  assert.equal(snapshot.tripMembers.length, 1);
  assert.equal(snapshot.tripMembers[0].tripId, "TR-1");
  await repo.close();
});

test("exports and imports a complete schema v2 snapshot", async () => {
  const { repo } = await open();
  await repo.createTransaction({ id: "TX-1", amount: 12, currency: "AED" });
  const backup = await repo.exportSnapshot();
  const target = await open();
  await target.repo.importSnapshot(backup);
  assert.deepEqual(await target.repo.exportSnapshot(), backup);
  await repo.close();
  await target.repo.close();
});

test("rejects malformed backup without changing existing records", async () => {
  const { repo } = await open();
  await repo.createTransaction({ id: "TX-1", amount: 12, currency: "AED" });
  const before = await repo.exportSnapshot();
  await assert.rejects(repo.importSnapshot({ schemaVersion: 2, transactions: [{ amount: 3 }], trips: [], tripMembers: [], users: [], budgets: [] }));
  assert.deepEqual(await repo.exportSnapshot(), before);
  await repo.close();
});

test("merges imported records without deleting unrelated local records", async () => {
  const { repo } = await open();
  await repo.createTransaction({ id: "TX-LOCAL", amount: 10, currency: "AED" });
  await repo.importSnapshot({ schemaVersion: 2, transactions: [{ id: "TX-IMPORT", amount: 20, currency: "AED" }], trips: [], tripMembers: [], users: [], budgets: [] });
  const ids = (await repo.exportSnapshot()).transactions.map(row => row.id).sort();
  assert.deepEqual(ids, ["TX-IMPORT", "TX-LOCAL"]);
  await repo.close();
});

test("preserves revoked trip membership history when membership list changes", async () => {
  const { repo } = await open();
  await repo.createTrip({ id: "TR-1", tripName: "Test trip" }, [
    { id: "TM-1", userId: "U-1", tripRole: "Organizer", membershipStatus: "Active" },
    { id: "TM-2", userId: "U-2", tripRole: "Member", membershipStatus: "Active" }
  ], [{ id: "U-1", name: "One" }, { id: "U-2", name: "Two" }]);
  await repo.updateTrip({ id: "TR-1", tripName: "Test trip", updatedByUserId: "U-1" }, [
    { id: "TM-1", userId: "U-1", tripRole: "Organizer" }
  ]);
  const memberships = (await repo.exportSnapshot()).tripMembers;
  assert.equal(memberships.length, 2);
  assert.equal(memberships.find(row => row.userId === "U-2").membershipStatus, "Revoked");
  await repo.close();
});

test("restores the last durable image when a write cannot be persisted", async () => {
  const store = new MemoryFileStore();
  const { repo } = await open(store);
  await repo.createTransaction({ id: "TX-DURABLE", amount: 10, currency: "AED" });
  const write = store.write.bind(store);
  store.write = async () => { throw new Error("simulated disk failure"); };
  await assert.rejects(repo.createTransaction({ id: "TX-LOST", amount: 99, currency: "AED" }), /could not be persisted/);
  store.write = write;
  const snapshot = await repo.exportSnapshot();
  assert.deepEqual(snapshot.transactions.map(row => row.id), ["TX-DURABLE"]);
  await repo.close();
});

test("backs up and verifies existing localStorage data before migrating it", async () => {
  const store = new MemoryFileStore();
  const legacy = {
    schemaVersion: 2,
    transactions: [{ id: "TX-OLD", amount: 77, currency: "AED" }],
    trips: [], tripMembers: [],
    users: [{ id: "U-1", name: "Existing user" }],
    budgets: []
  };
  const raw = JSON.stringify(legacy);
  const migrationStorage = { getItem: key => key === "ganathe.smartledger.dev.v1" ? raw : null };
  const repo = await LedgerSqlite.open({
    initSqlJs: () => initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") }),
    fileStore: store, migrationStorage
  });
  assert.equal(store.backup, raw);
  assert.equal(repo.readAll().transactions[0].id, "TX-OLD");
  assert.equal(repo.readAll().users[0].id, "U-1");
  await repo.close();
});
