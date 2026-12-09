const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const journal = require("../blockchain-operation-journal");

test("journal schema migration is repeatable and preserves existing operations", () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE blockchain_operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operationType TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING'
    );
    INSERT INTO blockchain_operations(operationType,status)
      VALUES ('PROJECT_REGISTRATION','PENDING');
  `);

  journal.ensureSchema(db);
  const operation = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  journal.ensureJournal(db, operation, { chainId: 31337, contractAddress: "0xabc" });

  assert.doesNotThrow(() => journal.ensureSchema(db));
  assert.doesNotThrow(() => journal.ensureJournal(db, operation));

  const header = db.prepare("SELECT * FROM blockchain_operation_journals WHERE operationId=1").get();
  assert.equal(header.operationType, "PROJECT_REGISTRATION");
  assert.equal(header.schemaVersion, journal.SCHEMA_VERSION);
  assert.equal(header.chainId, 31337);
  assert.equal(header.contractAddress, "0xabc");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operations").get().n, 1);

  db.close();
});

test("journal foreign keys prevent deleting an operation with an audit journal", () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE blockchain_operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operationType TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING'
    );
  `);
  journal.ensureSchema(db);
  const result = db.prepare("INSERT INTO blockchain_operations(operationType) VALUES ('PROJECT_REGISTRATION')").run();
  const operation = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(result.lastInsertRowid);
  journal.ensureJournal(db, operation);

  assert.throws(
    () => db.prepare("DELETE FROM blockchain_operations WHERE id=?").run(operation.id),
    /FOREIGN KEY constraint failed/
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_journals WHERE operationId=?").get(operation.id).n, 1);
  db.close();
});
