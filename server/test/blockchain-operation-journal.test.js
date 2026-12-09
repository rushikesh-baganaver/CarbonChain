const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const journal = require("../blockchain-operation-journal");

function setup() {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE blockchain_operations (id INTEGER PRIMARY KEY, operationType TEXT NOT NULL)");
  db.prepare("INSERT INTO blockchain_operations(id,operationType) VALUES(1,'PROJECT_REGISTRATION')").run();
  journal.ensureSchema(db);
  return db;
}

test("creates a versioned journal and records typed before/after row images", () => {
  const db = setup();
  const operation = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  const id = journal.recordEffect(db, operation, {
    phase: "INTENT", tableName: "projects", rowKey: { id: 42 },
    fields: { blockchainProjectRef: true, blockchainRegistrationStatus: true },
    before: { blockchainProjectRef: null, blockchainRegistrationStatus: null },
    after: { blockchainProjectRef: "0xabc", blockchainRegistrationStatus: "PENDING" }
  });
  const header = db.prepare("SELECT * FROM blockchain_operation_journals WHERE id=?").get(id);
  const effect = db.prepare("SELECT * FROM blockchain_operation_effect_rows WHERE journalId=?").get(id);
  assert.equal(header.operationId, 1);
  assert.equal(header.schemaVersion, journal.SCHEMA_VERSION);
  assert.equal(header.state, "CAPTURING");
  assert.deepEqual(JSON.parse(effect.fieldMaskJson), ["blockchainProjectRef", "blockchainRegistrationStatus"]);
  assert.deepEqual(JSON.parse(effect.beforeJson), { blockchainProjectRef: null, blockchainRegistrationStatus: null });
  assert.deepEqual(JSON.parse(effect.afterJson), { blockchainProjectRef: "0xabc", blockchainRegistrationStatus: "PENDING" });
  db.close();
});

test("rejects arbitrary tables, unsupported fields and invalid phases", () => {
  const db = setup();
  const operation = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  const base = { tableName: "projects", rowKey: { id: 42 }, fields: { blockchainProjectRef: true }, before: {}, after: {} };
  assert.throws(() => journal.recordEffect(db, operation, { ...base, phase: "EXECUTE", tableName: "users" }), /phase|allowlisted/);
  assert.throws(() => journal.recordEffect(db, operation, { ...base, phase: "INTENT", fields: { password: true } }), /field mask/);
  db.close();
});

test("records receipt coordinates without replacing operation identity", () => {
  const db = setup();
  const operation = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  journal.ensureJournal(db, operation);
  journal.setReceiptMetadata(db, 1, {
    chainId: 31337, contractAddress: "0xcontract", txHash: "0xtransaction", blockNumber: 9, logIndex: 2
  });
  const header = db.prepare("SELECT * FROM blockchain_operation_journals WHERE operationId=1").get();
  assert.equal(header.txHash, "0xtransaction");
  assert.equal(header.blockNumber, 9);
  assert.equal(header.logIndex, 2);
  assert.equal(header.state, "APPLIED");
  db.close();
});

test("journal capture participates in the caller transaction and rolls back atomically", () => {
  const db = setup();
  const operation = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  assert.throws(() => db.transaction(() => {
    journal.recordEffect(db, operation, {
      phase: "INTENT", tableName: "projects", rowKey: { id: 42 },
      fields: { blockchainProjectRef: true }, before: { blockchainProjectRef: null },
      after: { blockchainProjectRef: "0xabc" }
    });
    throw new Error("injected failure");
  })(), /injected failure/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_journals").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_effect_rows").get().n, 0);
  db.close();
});
