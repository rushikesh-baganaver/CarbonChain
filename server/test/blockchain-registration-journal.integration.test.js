const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const journal = require("../blockchain-operation-journal");

function setup() {
  const db = new Database(":memory:");
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE blockchain_operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operationType TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      txHash TEXT,
      chainId INTEGER,
      blockNumber INTEGER,
      logIndex INTEGER,
      errorMessage TEXT,
      updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY,
      blockchainProjectRef TEXT,
      blockchainRegistrationStatus TEXT,
      blockchainRegistrationTxHash TEXT,
      blockchainRegistrationBlockNumber INTEGER,
      blockchainRegistrationLogIndex INTEGER,
      blockchainTokenId TEXT,
      blockchainChainId INTEGER,
      blockchainContractAddress TEXT
    );
    INSERT INTO projects(id) VALUES (7);
  `);
  journal.ensureSchema(db);
  return db;
}

test("project-registration journal captures intent, submission and confirmation atomically", () => {
  const db = setup();
  const operation = db.transaction(() => {
    const result = db.prepare(
      "INSERT INTO blockchain_operations(operationType) VALUES('PROJECT_REGISTRATION')"
    ).run();
    const op = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(result.lastInsertRowid);
    const before = db.prepare("SELECT * FROM projects WHERE id=7").get();
    db.prepare(`UPDATE projects SET blockchainProjectRef=?, blockchainRegistrationStatus='PENDING',
      blockchainChainId=?, blockchainContractAddress=? WHERE id=7`)
      .run("0xprojectref", 31337, "0xcontract");
    const after = db.prepare("SELECT * FROM projects WHERE id=7").get();
    journal.recordEffect(db, op, {
      phase: "INTENT", tableName: "projects", rowKey: { id: 7 },
      fields: { blockchainProjectRef: true, blockchainRegistrationStatus: true,
        blockchainChainId: true, blockchainContractAddress: true },
      before, after, dependencyGroup: "PROJECT:7"
    });
    return op;
  })();

  db.transaction(() => {
    const before = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(operation.id);
    db.prepare("UPDATE blockchain_operations SET status='SUBMITTED',txHash='0xtx',chainId=31337 WHERE id=?")
      .run(operation.id);
    const after = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(operation.id);
    journal.recordEffect(db, operation, {
      phase: "SUBMISSION", tableName: "blockchain_operations", rowKey: { id: operation.id },
      fields: { status: true, txHash: true, chainId: true, updatedAt: true },
      before, after, metadata: { chainId: 31337, contractAddress: "0xcontract", txHash: "0xtx" }
    });
  })();

  db.transaction(() => {
    const beforeProject = db.prepare("SELECT * FROM projects WHERE id=7").get();
    db.prepare(`UPDATE projects SET blockchainRegistrationStatus='CONFIRMED',
      blockchainRegistrationTxHash='0xtx', blockchainRegistrationBlockNumber=88,
      blockchainRegistrationLogIndex=1, blockchainTokenId='7',
      blockchainChainId=31337, blockchainContractAddress='0xcontract' WHERE id=7`).run();
    const afterProject = db.prepare("SELECT * FROM projects WHERE id=7").get();
    journal.recordEffect(db, operation, {
      phase: "CONFIRMATION", tableName: "projects", rowKey: { id: 7 },
      fields: { blockchainRegistrationStatus: true, blockchainRegistrationTxHash: true,
        blockchainRegistrationBlockNumber: true, blockchainRegistrationLogIndex: true,
        blockchainTokenId: true, blockchainChainId: true, blockchainContractAddress: true },
      before: beforeProject, after: afterProject, dependencyGroup: "PROJECT:7"
    });
    const beforeOp = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(operation.id);
    db.prepare(`UPDATE blockchain_operations SET status='CONFIRMED',txHash='0xtx',
      chainId=31337,blockNumber=88,logIndex=1 WHERE id=?`).run(operation.id);
    const afterOp = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(operation.id);
    journal.recordEffect(db, operation, {
      phase: "CONFIRMATION", tableName: "blockchain_operations", rowKey: { id: operation.id },
      fields: { status: true, txHash: true, chainId: true, blockNumber: true, logIndex: true, updatedAt: true },
      before: beforeOp, after: afterOp
    });
    journal.setReceiptMetadata(db, operation.id, {
      chainId: 31337, contractAddress: "0xcontract", txHash: "0xtx", blockNumber: 88, logIndex: 1
    });
  })();

  const phases = db.prepare(`
    SELECT phase, COUNT(*) AS count FROM blockchain_operation_effect_rows
    WHERE journalId=(SELECT id FROM blockchain_operation_journals WHERE operationId=?)
    GROUP BY phase ORDER BY phase
  `).all(operation.id);
  assert.deepEqual(phases, [
    { phase: "CONFIRMATION", count: 2 },
    { phase: "INTENT", count: 1 },
    { phase: "SUBMISSION", count: 1 }
  ]);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(operation.id).status, "CONFIRMED");
  assert.equal(db.prepare("SELECT blockchainTokenId FROM projects WHERE id=7").get().blockchainTokenId, "7");
  const header = db.prepare("SELECT * FROM blockchain_operation_journals WHERE operationId=?").get(operation.id);
  assert.equal(header.state, "APPLIED");
  assert.equal(header.txHash, "0xtx");
  assert.equal(header.blockNumber, 88);
  db.close();
});

test("confirmation and its journal rows roll back together when a later write fails", () => {
  const db = setup();
  const op = db.prepare("INSERT INTO blockchain_operations(operationType) VALUES('PROJECT_REGISTRATION')").run();
  const operation = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.lastInsertRowid);
  assert.throws(() => db.transaction(() => {
    const before = db.prepare("SELECT * FROM projects WHERE id=7").get();
    db.prepare("UPDATE projects SET blockchainRegistrationStatus='CONFIRMED' WHERE id=7").run();
    const after = db.prepare("SELECT * FROM projects WHERE id=7").get();
    journal.recordEffect(db, operation, {
      phase: "CONFIRMATION", tableName: "projects", rowKey: { id: 7 },
      fields: { blockchainRegistrationStatus: true }, before, after
    });
    throw new Error("injected confirmation failure");
  })(), /injected confirmation failure/);
  assert.equal(db.prepare("SELECT blockchainRegistrationStatus FROM projects WHERE id=7").get().blockchainRegistrationStatus, null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_journals").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_effect_rows").get().n, 0);
  db.close();
});
