(function (root) {
  "use strict";

  const COLLECTIONS = ["transactions", "trips", "tripMembers", "users", "budgets"];
  const SCHEMA_VERSION = 1;
  const DB_FILE = "smart-ledger.sqlite";

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function assertCollection(name) {
    if (!COLLECTIONS.includes(name)) throw new Error("Unsupported Smart Ledger collection: " + name);
  }

  async function createOpfsFileStore(options) {
    const opts = options || {};
    const directory = opts.directory || await (await navigator.storage.getDirectory()).getDirectoryHandle("smart-ledger", { create: true });
    const file = await directory.getFileHandle(opts.fileName || DB_FILE, { create: true });
    return {
      async read() {
        const snapshot = await file.getFile();
        return snapshot.size ? new Uint8Array(await snapshot.arrayBuffer()) : null;
      },
      async write(bytes) {
        const writable = await file.createWritable({ keepExistingData: false });
        try {
          await writable.write(bytes);
          await writable.close();
        } catch (error) {
          try { await writable.abort(); } catch (_) {}
          throw error;
        }
      },
      async backupLegacy(rawText) {
        const backupHandle = await directory.getFileHandle("smart-ledger-pre-sqlite-backup.json", { create: true });
        const writable = await backupHandle.createWritable({ keepExistingData: false });
        await writable.write(rawText);
        await writable.close();
        const saved = await backupHandle.getFile();
        const verified = await saved.text();
        if (verified !== rawText) throw new Error("Pre-migration backup verification failed; the source data has not been changed.");
        return backupHandle.name;
      },
      name: opts.fileName || DB_FILE
    };
  }

  function normalizeLegacySnapshot(snapshot) {
    if (!snapshot || ![1, 2].includes(snapshot.schemaVersion)) throw new Error("The existing browser data has an unsupported schema version.");
    if (![snapshot.transactions, snapshot.trips, snapshot.budgets].every(Array.isArray)) throw new Error("The existing browser data is incomplete and has not been migrated.");
    if (snapshot.schemaVersion === 2) {
      return {
        schemaVersion: 2,
        transactions: snapshot.transactions,
        trips: snapshot.trips,
        tripMembers: Array.isArray(snapshot.tripMembers) ? snapshot.tripMembers : [],
        users: Array.isArray(snapshot.users) ? snapshot.users : [],
        budgets: snapshot.budgets
      };
    }
    const users = [
      { id: "JP-ADMIN", name: "Jayaprakash", email: "", householdRole: "HouseholdAdmin", status: "Active", isTripOnly: false },
      { id: "DEMO-ADMIN", name: "Demo Admin", email: "", householdRole: "HouseholdAdmin", status: "Active", isTripOnly: false },
      { id: "DEMO-MEMBER", name: "Demo Household Member", email: "", householdRole: "HouseholdMember", status: "Active", isTripOnly: false }
    ];
    const tripMembers = [];
    const trips = snapshot.trips.map(trip => {
      const next = { ...trip, currency: trip.currency || "AED" };
      const names = String(trip.members || trip.legacyMembers || "").split(/[|,\\n]/).map(value => value.trim()).filter(Boolean);
      const participants = [{ id: "DEMO-ADMIN", tripRole: "Organizer" }, ...names.map(name => {
        let user = users.find(item => item.name.toLowerCase() === name.toLowerCase());
        if (!user) {
          user = { id: "TRIP-ONLY-" + encodeURIComponent(name), name, email: "", householdRole: "TripOnly", status: "Active", isTripOnly: true };
          users.push(user);
        }
        return { id: user.id, tripRole: "Member" };
      })];
      participants.forEach(person => {
        if (!tripMembers.some(member => member.tripId === next.id && member.userId === person.id)) {
          tripMembers.push({ id: "TM-" + encodeURIComponent(next.id) + "-" + encodeURIComponent(person.id), tripId: next.id, userId: person.id, tripRole: person.tripRole, membershipStatus: "Active", invitedByUserId: "DEMO-ADMIN", joinedAt: null, addedAt: new Date().toISOString() });
        }
      });
      delete next.members;
      delete next.legacyMembers;
      return next;
    });
    const transactions = snapshot.transactions.map(row => ({ ...row, spentByUserId: row.spentByUserId || "DEMO-ADMIN", recordedByUserId: row.recordedByUserId || "DEMO-ADMIN" }));
    return { schemaVersion: 2, transactions, trips, tripMembers, users, budgets: snapshot.budgets };
  }

  class SqliteLedgerRepository {
    constructor(SQL, db, fileStore, initialData) {
      this.SQL = SQL;
      this.db = db;
      this.fileStore = fileStore;
      this.cache = initialData;
      this.closed = false;
      this.writeQueue = Promise.resolve();
      this.lastPersistedBytes = null;
    }

    static async open(options) {
      const opts = options || {};
      const initSqlJs = opts.initSqlJs || root.initSqlJs;
      if (typeof initSqlJs !== "function") throw new Error("The locally bundled SQL.js engine has not been loaded.");
      if (!opts.fileStore && !navigator.storage?.getDirectory) throw new Error("Origin Private File System is unavailable in this browser.");
      const fileStore = opts.fileStore || await createOpfsFileStore(opts);
      const SQL = await initSqlJs({ locateFile: name => (opts.wasmBaseUrl || "./vendor/sqljs/") + name });
      const bytes = await fileStore.read();
      const db = bytes ? new SQL.Database(bytes) : new SQL.Database();
      const repo = new SqliteLedgerRepository(SQL, db, fileStore, null);
      try {
        db.run("PRAGMA foreign_keys = ON");
        db.run("CREATE TABLE IF NOT EXISTS ledger_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
        db.run("CREATE TABLE IF NOT EXISTS ledger_entities (collection TEXT NOT NULL, id TEXT NOT NULL, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), PRIMARY KEY(collection,id)) WITHOUT ROWID");
        db.run("INSERT OR IGNORE INTO ledger_meta(key,value) VALUES('schema_version','1')");
        const integrity = db.exec("PRAGMA integrity_check")[0]?.values?.[0]?.[0];
        if (integrity !== "ok") throw new Error("SQLite integrity check failed: " + String(integrity || "no result"));
        repo.cache = repo.readAll();
        repo.lastPersistedBytes = bytes ? new Uint8Array(bytes) : null;
        if (!bytes) {
          const migrationStorage = opts.migrationStorage;
          const migrationKey = opts.migrationKey || "ganathe.smartledger.dev.v1";
          const legacyRaw = migrationStorage && migrationStorage.getItem(migrationKey);
          if (legacyRaw) {
            let legacySnapshot;
            try { legacySnapshot = normalizeLegacySnapshot(JSON.parse(legacyRaw)); }
            catch (error) { throw new Error("Existing browser data could not be validated. It remains untouched: " + error.message); }
            if (typeof fileStore.backupLegacy !== "function") throw new Error("A verified pre-migration backup destination is required.");
            await fileStore.backupLegacy(legacyRaw);
            await repo.importSnapshot(legacySnapshot);
            const verified = repo.readAll();
            for (const name of COLLECTIONS) {
              if (verified[name].length !== legacySnapshot[name].length) throw new Error("Migration verification failed for " + name + "; original browser data remains intact.");
            }
            repo.db.run("INSERT OR REPLACE INTO ledger_meta(key,value) VALUES('migration_source',?)", [migrationKey]);
            await repo.persist();
          } else {
            const demoUsers = [
              { id: "JP-ADMIN", name: "Jayaprakash", email: "", householdRole: "HouseholdAdmin", status: "Active", isTripOnly: false },
              { id: "DEMO-ADMIN", name: "Demo Admin", email: "", householdRole: "HouseholdAdmin", status: "Active", isTripOnly: false },
              { id: "DEMO-MEMBER", name: "Demo Household Member", email: "", householdRole: "HouseholdMember", status: "Active", isTripOnly: false }
            ];
            await repo.importSnapshot({ schemaVersion: 2, transactions: [], trips: [], tripMembers: [], users: demoUsers, budgets: [] });
          }
        }
        return repo;
      } catch (error) {
        db.close();
        repo.closed = true;
        throw error;
      }
    }

    ensureOpen() {
      if (this.closed) throw new Error("The Smart Ledger SQLite database is closed.");
    }

    readCollection(collection) {
      assertCollection(collection);
      const rows = this.db.exec("SELECT payload_json FROM ledger_entities WHERE collection = ? ORDER BY id", [collection])[0];
      return rows ? rows.values.map(row => JSON.parse(String(row[0]))) : [];
    }

    readAll() {
      this.ensureOpen();
      const result = { schemaVersion: 2 };
      COLLECTIONS.forEach(name => { result[name] = this.readCollection(name); });
      return result;
    }

    async persist() {
      const bytes = this.db.export();
      await this.fileStore.write(bytes);
      this.lastPersistedBytes = new Uint8Array(bytes);
    }

    async mutate(operation) {
      this.ensureOpen();
      const run = async () => {
        this.db.run("BEGIN IMMEDIATE");
        try {
          const result = operation();
          this.db.run("COMMIT");
          try { await this.persist(); }
          catch (error) {
            // Restore the last known durable image; never leave an unpersisted commit in memory.
            this.db.close();
            this.db = this.lastPersistedBytes
              ? new this.SQL.Database(this.lastPersistedBytes)
              : new this.SQL.Database();
            throw new Error("SQLite commit could not be persisted; the previous durable copy was restored: " + error.message);
          }
          this.cache = this.readAll();
          return clone(result);
        } catch (error) {
          try { this.db.run("ROLLBACK"); } catch (_) {}
          throw error;
        }
      };
      const lockedRun = async () => {
        const execute = async () => {
          // Refresh from the durable file while holding the origin-wide lock so
          // another open tab cannot overwrite a newer committed database image.
          const latest = await this.fileStore.read();
          if (latest && (!this.lastPersistedBytes || latest.length !== this.lastPersistedBytes.length ||
              latest.some((value, index) => value !== this.lastPersistedBytes[index]))) {
            this.db.close();
            this.db = new this.SQL.Database(latest);
            this.lastPersistedBytes = new Uint8Array(latest);
            this.cache = this.readAll();
          }
          return run();
        };
        const locks = root.navigator && root.navigator.locks;
        return locks && typeof locks.request === "function"
          ? locks.request("smart-ledger-sqlite-" + (this.fileStore.name || DB_FILE), { mode: "exclusive" }, execute)
          : execute();
      };
      const next = this.writeQueue.then(lockedRun, lockedRun);
      this.writeQueue = next.then(() => undefined, () => undefined);
      return next;
    }

    async put(collection, row) {
      assertCollection(collection);
      if (!row || typeof row.id !== "string" || !row.id.trim()) throw new Error("Every Smart Ledger record must have a non-empty string ID.");
      return this.mutate(() => {
        this.db.run("INSERT INTO ledger_entities(collection,id,payload_json) VALUES(?,?,?) ON CONFLICT(collection,id) DO UPDATE SET payload_json=excluded.payload_json", [collection, row.id, JSON.stringify(row)]);
        return row;
      });
    }

    async remove(collection, id) {
      assertCollection(collection);
      return this.mutate(() => {
        this.db.run("DELETE FROM ledger_entities WHERE collection = ? AND id = ?", [collection, id]);
        return { id };
      });
    }

    async readSnapshot() {
      await this.writeQueue;
      return clone(this.readAll());
    }

    async createTransaction(row) {
      if (this.readCollection("transactions").some(item => item.id === row.id)) throw new Error("That transaction ID already exists.");
      return this.put("transactions", row).then(() => this.readAll());
    }
    async updateTransaction(row) {
      if (!this.readCollection("transactions").some(item => item.id === row.id)) throw new Error("Transaction not found. Refresh and try again.");
      return this.put("transactions", row).then(() => this.readAll());
    }
    async deleteTransaction(id) { await this.remove("transactions", id); return this.readAll(); }

    async createTrip(row, memberships, newUsers) {
      if (this.readCollection("trips").some(item => item.id === row.id)) throw new Error("That trip ID already exists.");
      return this.mutate(() => {
        (newUsers || []).forEach(user => this.db.run("INSERT OR IGNORE INTO ledger_entities VALUES('users',?,?)", [user.id, JSON.stringify(user)]));
        this.db.run("INSERT INTO ledger_entities VALUES('trips',?,?)", [row.id, JSON.stringify({ ...row, currency: row.currency || "AED" })]);
        (memberships || []).forEach(member => this.db.run("INSERT INTO ledger_entities VALUES('tripMembers',?,?)", [member.id, JSON.stringify({ ...member, tripId: row.id })]));
        return row;
      }).then(() => this.readAll());
    }
    async updateTrip(row, memberships, newUsers) {
      return this.mutate(() => {
        const exists = this.db.exec("SELECT 1 FROM ledger_entities WHERE collection='trips' AND id=?", [row.id])[0]?.values?.length;
        if (!exists) throw new Error("Trip not found. Refresh and try again.");
        this.db.run("UPDATE ledger_entities SET payload_json=? WHERE collection='trips' AND id=?", [JSON.stringify({ ...row, currency: row.currency || "AED" }), row.id]);
        (newUsers || []).forEach(user => this.db.run("INSERT OR IGNORE INTO ledger_entities VALUES('users',?,?)", [user.id, JSON.stringify(user)]));
        if (memberships !== undefined) {
          const existingRows = this.db.exec(
            "SELECT id,payload_json FROM ledger_entities WHERE collection='tripMembers'",
          )[0]?.values || [];
          const existing = existingRows.map(values => JSON.parse(String(values[1])))
            .filter(member => member.tripId === row.id);
          const selected = new Map((memberships || []).map(member => [member.userId, member]));
          const now = new Date().toISOString();
          existing.forEach(member => {
            const replacement = selected.get(member.userId);
            if (replacement) {
              const next = { ...member, ...replacement, id: member.id, tripId: row.id, membershipStatus: "Active" };
              this.db.run("UPDATE ledger_entities SET payload_json=? WHERE collection='tripMembers' AND id=?", [JSON.stringify(next), member.id]);
              selected.delete(member.userId);
            } else if ((member.membershipStatus || "Active") !== "Revoked") {
              const revoked = { ...member, membershipStatus: "Revoked", revokedAt: now, revokedByUserId: row.updatedByUserId || row.createdByUserId || "" };
              this.db.run("UPDATE ledger_entities SET payload_json=? WHERE collection='tripMembers' AND id=?", [JSON.stringify(revoked), member.id]);
            }
          });
          selected.forEach(member => {
            const next = { ...member, tripId: row.id };
            this.db.run("INSERT INTO ledger_entities VALUES('tripMembers',?,?)", [next.id, JSON.stringify(next)]);
          });
        }
        return row;
      }).then(() => this.readAll());
    }
    async deleteTrip() { throw new Error("Trips cannot be deleted. Close the trip instead so its history remains intact."); }

    async upsertBudget(row) {
      const existing = this.readCollection("budgets").find(item => item.id === row.id || (item.category === row.category && item.currency === row.currency));
      const next = existing ? { ...existing, ...row, id: existing.id } : row;
      await this.put("budgets", next);
      return this.readAll();
    }
    async deleteBudget(id) { await this.remove("budgets", id); return this.readAll(); }

    async exportSnapshot() {
      await this.writeQueue;
      return clone(this.readAll());
    }
    async importSnapshot(snapshot) {
      if (!snapshot || snapshot.schemaVersion !== 2 || COLLECTIONS.some(name => !Array.isArray(snapshot[name]))) {
        throw new Error("This backup is not a supported Smart Ledger v2 backup.");
      }
      return this.mutate(() => {
        COLLECTIONS.forEach(collection => {
          const currentRows = this.db.exec("SELECT id,payload_json FROM ledger_entities WHERE collection=?", [collection])[0]?.values || [];
          const records = new Map(currentRows.map(values => [String(values[0]), JSON.parse(String(values[1]))]));
          snapshot[collection].forEach(row => {
            if (!row || typeof row.id !== "string" || !row.id.trim()) throw new Error("Backup contains a record without an ID.");
            records.set(row.id, row);
          });
          records.forEach((row, id) => {
            this.db.run("INSERT INTO ledger_entities(collection,id,payload_json) VALUES(?,?,?) ON CONFLICT(collection,id) DO UPDATE SET payload_json=excluded.payload_json", [collection, id, JSON.stringify(row)]);
          });
        });
        return { imported: true };
      }).then(() => this.readAll());
    }

    async close() {
      await this.writeQueue;
      if (this.closed) return;
      this.db.close();
      this.closed = true;
    }

    getInfo() {
      return { provider: "sqlite-opfs", key: "smart-ledger.sqlite", databaseName: this.fileStore.name || DB_FILE, deviceScoped: true, crossTabWriteLock: !!(root.navigator && root.navigator.locks && root.navigator.locks.request), realDataAllowed: false, schemaVersion: SCHEMA_VERSION };
    }
  }

  root.GanatheLedgerSqliteRepository = {
    COLLECTIONS, SCHEMA_VERSION, DB_FILE, createOpfsFileStore, normalizeLegacySnapshot,
    open: options => SqliteLedgerRepository.open(options),
    SqliteLedgerRepository
  };
  if (typeof module !== "undefined" && module.exports) module.exports = root.GanatheLedgerSqliteRepository;
})(typeof window !== "undefined" ? window : globalThis);
