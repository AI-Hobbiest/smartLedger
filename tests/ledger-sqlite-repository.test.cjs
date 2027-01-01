"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const initSqlJs = require("sql.js");
const LedgerSqlite = require("../preview/assets/js/ledger-sqlite-repository.js");

class MemoryFileStore {
  constructor() { this.bytes = null; this.name = "memory.sqlite"; }
  async read() { return this.bytes ? new Uint8Array(this.bytes) : null; }
  async write(bytes) { this.bytes = new Uint8Array(bytes); }
}

async function open(store = new MemoryFileStore()) {
  const repo = await LedgerSqlite.open({ initSqlJs, fileStore: store });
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
  assert.equal(snapshot.users.length, 1);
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
