"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const journal = require("../blockchain-operation-journal");
const { executeReorgRecovery } = require("../blockchain-operation-recovery-executor");
const indexer = require("../blockchain-indexer");

const CHAIN = 31337;
const CONTRACT = "0x2222222222222222222222222222222222222222";
const TX = "0x" + "aa".repeat(32);

function withDatabase(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "carbonchain-stage-one-"));
  const filename = path.join(dir, "carbonchain-test.sqlite");
  const db = new Database(filename);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  t.after(() => {
    try { db.close(); } catch {}
    for (const suffix of ["", "-wal", "-shm"]) {
      try { fs.rmSync(filename + suffix, { force: true }); } catch {}
    }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  });
  return { db, filename };
}

function seedRecoveryScenario(db) {
  db.exec(`
    CREATE TABLE blockchain_operations(
      id INTEGER PRIMARY KEY, operationType TEXT, status TEXT, txHash TEXT, chainId INTEGER,
      blockNumber INTEGER, logIndex INTEGER, errorMessage TEXT, updatedAt TEXT
    );
    CREATE TABLE portfolio(
      id INTEGER PRIMARY KEY, userId INTEGER, tokenId TEXT, creditsOwned REAL, totalSpent REAL
    );
    INSERT INTO portfolio VALUES(10,2,'CC-7',90,0);
    CREATE TABLE blockchain_reorg_incidents(
      id INTEGER PRIMARY KEY, chainId INTEGER, contractAddress TEXT, ancestorBlock INTEGER,
      txHash TEXT, blockNumber INTEGER, status TEXT
    );
    CREATE TABLE blockchain_indexer_state(
      chainId INTEGER, contractAddress TEXT, lastBlock INTEGER, updatedAt TEXT
    );
    CREATE TABLE blockchain_indexer_blocks(
      chainId INTEGER, contractAddress TEXT, blockNumber INTEGER
    );
    CREATE TABLE blockchain_indexer_events(
      chainId INTEGER, contractAddress TEXT, txHash TEXT, blockNumber INTEGER, status TEXT
    );
    INSERT INTO blockchain_indexer_state VALUES(31337,'${CONTRACT}',110,'before');
    INSERT INTO blockchain_indexer_blocks VALUES(31337,'${CONTRACT}',101),(31337,'${CONTRACT}',110);
    INSERT INTO blockchain_indexer_events VALUES(31337,'${CONTRACT}','${TX}',105,'REORG_REVIEW_REQUIRED');
  `);

  journal.ensureSchema(db);
  const op = {
    id: 1, operationType: "MARKET_TRANSFER", status: "PENDING", txHash: null,
    chainId: null, blockNumber: null, logIndex: null, errorMessage: null, updatedAt: "t1"
  };
  db.prepare("INSERT INTO blockchain_operations VALUES(1,?,'PENDING',NULL,NULL,NULL,NULL,NULL,'t1')")
    .run(op.operationType);
  journal.recordEffect(db, op, {
    phase: "INTENT", tableName: "blockchain_operations", rowKey: { id: 1 },
    fields: { status: true, txHash: true, chainId: true, updatedAt: true },
    before: null, after: op, effectKind: "INSERT"
  });
  const beforeSubmit = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  db.prepare("UPDATE blockchain_operations SET status='SUBMITTED',txHash=?,chainId=?,updatedAt='t2' WHERE id=1")
    .run(TX, CHAIN);
  const afterSubmit = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  journal.recordEffect(db, op, {
    phase: "SUBMISSION", tableName: "blockchain_operations", rowKey: { id: 1 },
    fields: { status: true, txHash: true, chainId: true, updatedAt: true },
    before: beforeSubmit, after: afterSubmit
  });
  const beforePortfolio = db.prepare("SELECT * FROM portfolio WHERE id=10").get();
  db.prepare("UPDATE portfolio SET creditsOwned=100 WHERE id=10").run();
  const afterPortfolio = db.prepare("SELECT * FROM portfolio WHERE id=10").get();
  journal.recordEffect(db, op, {
    phase: "CONFIRMATION", tableName: "portfolio", rowKey: { id: 10 },
    fields: { creditsOwned: true }, before: beforePortfolio, after: afterPortfolio,
    dependencyGroup: "TOKEN:CC-7"
  });
  const beforeOp = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  db.prepare("UPDATE blockchain_operations SET status='REORG_REVIEW_REQUIRED',blockNumber=105,logIndex=3,updatedAt='t3' WHERE id=1").run();
  const afterOp = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  journal.recordEffect(db, op, {
    phase: "CONFIRMATION", tableName: "blockchain_operations", rowKey: { id: 1 },
    fields: { status: true, txHash: true, chainId: true, blockNumber: true, logIndex: true, updatedAt: true },
    before: beforeOp, after: afterOp
  });
  journal.setReceiptMetadata(db, 1, {
    chainId: CHAIN, contractAddress: CONTRACT, txHash: TX, blockNumber: 105, logIndex: 3
  }, "APPLIED");
  db.prepare(`INSERT INTO blockchain_reorg_incidents
    (chainId,contractAddress,ancestorBlock,txHash,blockNumber,status)
    VALUES(?,?,?,?,?,'REVIEW_REQUIRED')`).run(CHAIN, CONTRACT, 100, TX, 105);
}

const proven = async operation => ({
  classification: "ORPHANED_PROVEN", txHash: operation.txHash, chainId: CHAIN,
  contractAddress: CONTRACT, ancestorBlock: 100, stableHead: 180,
  finalityDepth: 12, canonicalHeadNumber: 192,
  canonicalHeadHash: "0x" + "ab".repeat(32),
  scannedFromBlock: 101, scannedThroughBlock: 180
});

function recoveryOptions() {
  return {
    operationIds: [1], chainId: CHAIN, contractAddress: CONTRACT,
    ancestorBlock: 100, verifyOrphanProof: proven
  };
}

test("Stage 1: on-disk WAL database recovery survives close and reopen with audit integrity", async t => {
  const { db, filename } = withDatabase(t);
  seedRecoveryScenario(db);

  const result = await executeReorgRecovery(db, recoveryOptions());
  assert.equal(result.mode, "EXECUTED");
  assert.deepEqual(result.operationsReversed, [1]);
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned, 90);

  const operation = db.prepare("SELECT status,txHash,chainId,blockNumber,logIndex FROM blockchain_operations WHERE id=1").get();
  assert.deepEqual(operation, {
    status: "REORG_REVERSED", txHash: TX, chainId: CHAIN, blockNumber: 105, logIndex: 3
  });
  assert.equal(db.prepare("SELECT state FROM blockchain_operation_journals WHERE operationId=1").get().state, "REVERSED");
  assert.equal(db.prepare("SELECT status FROM blockchain_reorg_incidents WHERE txHash=?").get(TX).status, "RECOVERED");
  assert.equal(db.prepare("SELECT lastBlock FROM blockchain_indexer_state WHERE chainId=?").get(CHAIN).lastBlock, 100);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_indexer_blocks WHERE blockNumber>100").get().n, 0);
  assert.equal(db.prepare("SELECT status FROM blockchain_indexer_events WHERE txHash=?").get(TX).status, "REORG_REVERSED");
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.deepEqual(db.pragma("foreign_key_check"), []);

  // Force all committed WAL pages into the main file, then reopen as a fresh process would.
  db.pragma("wal_checkpoint(TRUNCATE)");
  db.close();
  const reopened = new Database(filename);
  try {
    assert.equal(reopened.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned, 90);
    assert.equal(reopened.prepare("SELECT status FROM blockchain_operations WHERE id=1").get().status, "REORG_REVERSED");
    assert.equal(reopened.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows").get().n, 4);
    assert.equal(reopened.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(reopened.pragma("foreign_key_check"), []);
  } finally {
    reopened.close();
  }
});

test("Stage 1: unproven or mismatched orphan evidence causes zero database writes", async t => {
  const { db } = withDatabase(t);
  seedRecoveryScenario(db);
  const before = db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned;

  await assert.rejects(() => executeReorgRecovery(db, {
    ...recoveryOptions(),
    verifyOrphanProof: async operation => ({ ...await proven(operation), classification: "NOT_FOUND_UNPROVEN" })
  }), /canonical orphan proof/);

  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned, before);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=1").get().status, "REORG_REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT state FROM blockchain_operation_journals WHERE operationId=1").get().state, "APPLIED");
});

test("Stage 1: a mid-recovery SQL failure rolls back every projection and audit-state write", async t => {
  const { db } = withDatabase(t);
  seedRecoveryScenario(db);
  db.exec(`CREATE TRIGGER reject_recovery BEFORE UPDATE OF creditsOwned ON portfolio
    WHEN NEW.creditsOwned = 90 BEGIN SELECT RAISE(ABORT, 'injected recovery failure'); END;`);

  await assert.rejects(() => executeReorgRecovery(db, recoveryOptions()), /injected recovery failure/);
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned, 100);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=1").get().status, "REORG_REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT state FROM blockchain_operation_journals WHERE operationId=1").get().state, "APPLIED");
  assert.equal(db.prepare("SELECT status FROM blockchain_reorg_incidents WHERE txHash=?").get(TX).status, "REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT lastBlock FROM blockchain_indexer_state WHERE chainId=?").get(CHAIN).lastBlock, 110);
});

test("Stage 1: canonical re-inclusion is quarantined without replaying business effects", async t => {
  const { db } = withDatabase(t);
  seedRecoveryScenario(db);
  await executeReorgRecovery(db, recoveryOptions());

  const receipt = {
    transactionHash: TX, blockNumber: 130, blockHash: "0x" + "cd".repeat(32),
    status: 1, to: CONTRACT
  };
  const provider = {
    getTransactionReceipt: async () => receipt,
    getTransaction: async () => ({ to: CONTRACT }),
    getBlock: async () => ({ hash: receipt.blockHash })
  };
  const changed = await indexer.quarantineReincludedOperations(db, provider, {
    chainId: CHAIN, contractAddress: CONTRACT
  });

  assert.equal(changed.length, 1);
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned, 90);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=1").get().status, "REORG_REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT state FROM blockchain_operation_journals WHERE operationId=1").get().state, "QUARANTINED");
  assert.equal(db.prepare("SELECT status FROM blockchain_reorg_incidents WHERE txHash=? ORDER BY id DESC LIMIT 1").get(TX).status, "REVIEW_REQUIRED");
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
});
