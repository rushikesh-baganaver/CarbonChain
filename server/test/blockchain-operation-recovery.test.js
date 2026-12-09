const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const journal = require("../blockchain-operation-journal");
const { buildReorgRecoveryPlan } = require("../blockchain-operation-recovery");

const CONTRACT = "0x2222222222222222222222222222222222222222";
const CHAIN = 31337;

function fixture() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE blockchain_operations(
      id INTEGER PRIMARY KEY AUTOINCREMENT, operationType TEXT NOT NULL, status TEXT NOT NULL,
      txHash TEXT, chainId INTEGER, blockNumber INTEGER, logIndex INTEGER,
      errorMessage TEXT, updatedAt TEXT NOT NULL
    );
    CREATE TABLE portfolio(
      id INTEGER PRIMARY KEY, userId INTEGER, tokenId TEXT, creditsOwned REAL, totalSpent REAL
    );
    INSERT INTO portfolio VALUES(10,2,'token-7',100,0);
    CREATE TABLE carbon_credits(
      id INTEGER PRIMARY KEY, projectId INTEGER, tokenId TEXT, totalCredits REAL,
      availableCredits REAL, pricePerCredit REAL, status TEXT, onchainTokenId TEXT,
      chainId INTEGER, contractAddress TEXT, issuanceTxHash TEXT
    );
    INSERT INTO carbon_credits VALUES(7,7,'token-7',100,100,10,'Available','7',31337,'${CONTRACT}','0xissue');
  `);
  journal.ensureSchema(db);
  return db;
}

function addConfirmedOperation(db, { blockNumber, logIndex, beforeCredits, afterCredits, txSuffix }) {
  const txHash = "0x" + txSuffix.repeat(32);
  const inserted = db.prepare(`
    INSERT INTO blockchain_operations(operationType,status,txHash,chainId,blockNumber,logIndex,updatedAt)
    VALUES('MARKET_TRANSFER','PENDING',NULL,NULL,NULL,NULL,'t1')
  `).run();
  const id = Number(inserted.lastInsertRowid);
  const operation = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(id);
  const opFields = { status: true, txHash: true, chainId: true, updatedAt: true };
  journal.recordEffect(db, operation, {
    phase: "INTENT", tableName: "blockchain_operations", rowKey: { id },
    fields: opFields, before: null, after: operation, effectKind: "INSERT"
  });

  const beforeSubmit = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(id);
  db.prepare("UPDATE blockchain_operations SET status='SUBMITTED',txHash=?,chainId=?,updatedAt='t2' WHERE id=?")
    .run(txHash, CHAIN, id);
  const afterSubmit = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(id);
  journal.recordEffect(db, operation, {
    phase: "SUBMISSION", tableName: "blockchain_operations", rowKey: { id },
    fields: opFields, before: beforeSubmit, after: afterSubmit
  });

  const portfolioBefore = db.prepare("SELECT * FROM portfolio WHERE id=10").get();
  assert.equal(portfolioBefore.creditsOwned, beforeCredits);
  db.prepare("UPDATE portfolio SET creditsOwned=? WHERE id=10").run(afterCredits);
  const portfolioAfter = db.prepare("SELECT * FROM portfolio WHERE id=10").get();
  journal.recordEffect(db, operation, {
    phase: "CONFIRMATION", tableName: "portfolio", rowKey: { id: 10 },
    fields: { creditsOwned: true }, before: portfolioBefore, after: portfolioAfter,
    dependencyGroup: "TOKEN:token-7"
  });

  const beforeConfirm = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(id);
  db.prepare("UPDATE blockchain_operations SET status='CONFIRMED',blockNumber=?,logIndex=?,updatedAt='t3' WHERE id=?")
    .run(blockNumber, logIndex, id);
  const afterConfirm = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(id);
  journal.recordEffect(db, operation, {
    phase: "CONFIRMATION", tableName: "blockchain_operations", rowKey: { id },
    fields: { status: true, txHash: true, chainId: true, blockNumber: true, logIndex: true, updatedAt: true },
    before: beforeConfirm, after: afterConfirm
  });
  journal.setReceiptMetadata(db, id, {
    chainId: CHAIN, contractAddress: CONTRACT, txHash, blockNumber, logIndex
  }, "APPLIED");
  return { id, txHash };
}

function plan(db, operationIds) {
  return buildReorgRecoveryPlan(db, { operationIds, chainId: CHAIN, contractAddress: CONTRACT, ancestorBlock: 100 });
}

test("builds a read-only reverse-order plan and preserves the operation audit anchor", () => {
  const db = fixture();
  try {
    const op = addConfirmedOperation(db, { blockNumber: 105, logIndex: 6, beforeCredits: 100, afterCredits: 90, txSuffix: "a1" });
    const beforeOperation = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
    const beforePortfolio = db.prepare("SELECT * FROM portfolio WHERE id=10").get();
    const result = plan(db, [op.id]);

    assert.equal(result.mode, "PLAN_ONLY");
    assert.equal(result.safeToPlan, true);
    assert.equal(result.writesPerformed, false);
    assert.equal(result.automaticApplyEnabled, false);
    assert.equal(result.canonicalityProofRequired, true);
    assert.equal(result.ancestorBlock, 100);
    assert.equal(result.effectCount, 4);
    assert.equal(result.preservedAuditEffectCount, 1);
    assert.equal(result.steps[0].tableName, "blockchain_operations");
    assert.equal(result.steps[0].action, "RESTORE_BEFORE_IMAGE");
    assert.equal(result.steps.at(-1).tableName, "blockchain_operations");
    assert.equal(result.steps.at(-1).action, "PRESERVE_AUDIT_ROW");
    assert.equal(db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id).status, beforeOperation.status);
    assert.deepEqual(db.prepare("SELECT * FROM portfolio WHERE id=10").get(), beforePortfolio);
  } finally {
    db.close();
  }
});

test("rejects recovery when a current business row no longer matches its journal after-image", () => {
  const db = fixture();
  try {
    const op = addConfirmedOperation(db, { blockNumber: 105, logIndex: 6, beforeCredits: 100, afterCredits: 90, txSuffix: "a2" });
    db.prepare("UPDATE portfolio SET creditsOwned=80 WHERE id=10").run();
    assert.throws(() => plan(db, [op.id]), /current row no longer matches/);
  } finally {
    db.close();
  }
});

test("rejects a selected operation when a later confirmed operation shares its dependency group", () => {
  const db = fixture();
  try {
    const first = addConfirmedOperation(db, { blockNumber: 105, logIndex: 6, beforeCredits: 100, afterCredits: 90, txSuffix: "a3" });
    // This later operation is represented by a journal on the same token group,
    // but it is deliberately omitted from the proposed reorg set.
    const laterId = db.prepare(`
      INSERT INTO blockchain_operations(operationType,status,txHash,chainId,blockNumber,logIndex,updatedAt)
      VALUES('ISSUANCE','CONFIRMED','0x${"b3".repeat(32)}',31337,106,1,'t4')
    `).run().lastInsertRowid;
    const later = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(laterId);
    journal.recordEffect(db, later, {
      phase: "CONFIRMATION", tableName: "carbon_credits", rowKey: { id: 7 },
      fields: { availableCredits: true },
      before: { availableCredits: 100 }, after: { availableCredits: 95 },
      dependencyGroup: "TOKEN:token-7"
    });
    journal.setReceiptMetadata(db, later.id, {
      chainId: CHAIN, contractAddress: CONTRACT, txHash: later.txHash, blockNumber: 106, logIndex: 1
    }, "APPLIED");
    assert.throws(() => plan(db, [first.id]), /later or unpositioned operation shares dependency group/);
  } finally {
    db.close();
  }
});

test("reverses selected dependent operations in descending chain order", () => {
  const db = fixture();
  try {
    const first = addConfirmedOperation(db, { blockNumber: 105, logIndex: 6, beforeCredits: 100, afterCredits: 90, txSuffix: "a4" });
    const second = addConfirmedOperation(db, { blockNumber: 106, logIndex: 2, beforeCredits: 90, afterCredits: 80, txSuffix: "a5" });
    const result = plan(db, [first.id, second.id]);
    assert.deepEqual(result.operationOrder.map(item => item.operationId), [second.id, first.id]);
    const portfolioSteps = result.steps.filter(step => step.tableName === "portfolio");
    assert.deepEqual(portfolioSteps.map(step => [step.expectedAfter.creditsOwned, step.restoreBefore.creditsOwned]), [
      [80, 90],
      [90, 100]
    ]);
  } finally {
    db.close();
  }
});

test("rejects tampered journal images and missing journals", () => {
  const db = fixture();
  try {
    const op = addConfirmedOperation(db, { blockNumber: 105, logIndex: 6, beforeCredits: 100, afterCredits: 90, txSuffix: "a6" });
    db.prepare("UPDATE blockchain_operation_effect_rows SET afterHash='tampered' WHERE tableName='portfolio'").run();
    assert.throws(() => plan(db, [op.id]), /image hash mismatch/);
    assert.throws(() => plan(db, [999]), /no journal header/);
  } finally {
    db.close();
  }
});

test("rejects a selected operation at or below the proposed common ancestor", () => {
  const db = fixture();
  try {
    const op = addConfirmedOperation(db, { blockNumber: 105, logIndex: 6, beforeCredits: 100, afterCredits: 90, txSuffix: "a7" });
    assert.throws(
      () => buildReorgRecoveryPlan(db, { operationIds: [op.id], chainId: CHAIN, contractAddress: CONTRACT, ancestorBlock: 105 }),
      /above the common ancestor/
    );
  } finally {
    db.close();
  }
});

test("rejects a later confirmed legacy operation with no dependency journal", () => {
  const db = fixture();
  try {
    const first = addConfirmedOperation(db, { blockNumber: 105, logIndex: 6, beforeCredits: 100, afterCredits: 90, txSuffix: "a8" });
    db.prepare(`
      INSERT INTO blockchain_operations(operationType,status,txHash,chainId,blockNumber,logIndex,updatedAt)
      VALUES('RETIREMENT','CONFIRMED','0x${"b8".repeat(32)}',31337,106,1,'t4')
    `).run();
    assert.throws(() => plan(db, [first.id]), /later confirmed legacy operation has no dependency journal/);
  } finally {
    db.close();
  }
});

test("rejects a confirmed legacy operation whose receipt coordinates are incomplete", () => {
  const db = fixture();
  try {
    const first = addConfirmedOperation(db, { blockNumber: 105, logIndex: 6, beforeCredits: 100, afterCredits: 90, txSuffix: "a9" });
    db.prepare(`
      INSERT INTO blockchain_operations(operationType,status,txHash,chainId,blockNumber,logIndex,updatedAt)
      VALUES('ROLE_UPDATE','CONFIRMED','0x${"b9".repeat(32)}',31337,NULL,NULL,'t4')
    `).run();
    assert.throws(() => plan(db, [first.id]), /legacy operation has no complete receipt coordinates/);
  } finally {
    db.close();
  }
});

test("rejects journals that do not declare dependency-group coverage", () => {
  const db = fixture();
  try {
    const txHash = "0x" + "c1".repeat(32);
    const id = db.prepare(`
      INSERT INTO blockchain_operations(operationType,status,txHash,chainId,blockNumber,logIndex,updatedAt)
      VALUES('PLATFORM_CONTROL','CONFIRMED',?,31337,105,6,'t1')
    `).run(txHash).lastInsertRowid;
    const operation = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(id);
    journal.recordEffect(db, operation, {
      phase: "CONFIRMATION", tableName: "blockchain_operations", rowKey: { id },
      fields: { status: true, txHash: true, chainId: true, blockNumber: true, logIndex: true, updatedAt: true },
      before: { status: "SUBMITTED", txHash, chainId: 31337, blockNumber: null, logIndex: null, updatedAt: "t1" },
      after: operation
    });
    journal.setReceiptMetadata(db, id, { chainId: CHAIN, contractAddress: CONTRACT, txHash, blockNumber: 105, logIndex: 6 }, "APPLIED");
    assert.throws(() => plan(db, [id]), /without dependency-group coverage/);
  } finally {
    db.close();
  }
});

test("rejects deleted-row journal effects that omit part of the database row", () => {
  const db = fixture();
  try {
    const txHash = "0x" + "c2".repeat(32);
    const id = db.prepare(`
      INSERT INTO blockchain_operations(operationType,status,txHash,chainId,blockNumber,logIndex,updatedAt)
      VALUES('MARKET_TRANSFER','CONFIRMED',?,31337,105,6,'t1')
    `).run(txHash).lastInsertRowid;
    const operation = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(id);
    const before = db.prepare("SELECT * FROM portfolio WHERE id=10").get();
    db.prepare("DELETE FROM portfolio WHERE id=10").run();
    journal.recordEffect(db, operation, {
      phase: "CONFIRMATION", tableName: "portfolio", rowKey: { id: 10 },
      fields: { creditsOwned: true }, before: { creditsOwned: before.creditsOwned }, after: null,
      effectKind: "DELETE", dependencyGroup: "PORTFOLIO:2:token-7"
    });
    journal.setReceiptMetadata(db, id, { chainId: CHAIN, contractAddress: CONTRACT, txHash, blockNumber: 105, logIndex: 6 }, "APPLIED");
    assert.throws(() => plan(db, [id]), /DELETE effect without a complete before-image/);
  } finally {
    db.close();
  }
});
