"use strict";

const { TABLE_COLUMNS } = require("./blockchain-operation-journal");
const { buildReorgRecoveryPlan } = require("./blockchain-operation-recovery");
const { proveOrphanedTransaction } = require("./blockchain-operation-orphan-proof");

const PRESERVED_AUDIT_TABLES = new Set([
  "blockchain_operations", "notifications", "credit_price_history", "trades", "retirements"
]);

function normalizeProofSnapshot(proof, expected) {
  const integerFields = [
    "chainId",
    "ancestorBlock",
    "stableHead",
    "finalityDepth",
    "canonicalHeadNumber",
    "scannedFromBlock",
    "scannedThroughBlock"
  ];

  const values = {};

  for (const field of integerFields) {
    if (typeof proof[field] !== "number" || !Number.isSafeInteger(proof[field]) || proof[field] < 0) {
      throw new Error("Recovery execution refused: canonical proof contains invalid snapshot metadata.");
    }
    values[field] = proof[field];

    if (!Number.isSafeInteger(values[field]) || values[field] < 0) {
      throw new Error("Recovery execution refused: canonical proof contains invalid snapshot metadata.");
    }
  }

  const contractAddress = String(proof.contractAddress || "");
  const canonicalHeadHash = String(proof.canonicalHeadHash || "");

  if (!/^0x[0-9a-fA-F]{40}$/.test(contractAddress) ||
      !/^0x[0-9a-fA-F]{64}$/.test(canonicalHeadHash) ||
      values.finalityDepth < 1 ||
      values.stableHead <= values.ancestorBlock ||
      values.canonicalHeadNumber - values.stableHead !== values.finalityDepth ||
      values.scannedFromBlock !== values.ancestorBlock + 1 ||
      values.scannedThroughBlock !== values.stableHead ||
      values.chainId !== Number(expected.chainId) ||
      values.ancestorBlock !== Number(expected.ancestorBlock) ||
      contractAddress.toLowerCase() !== String(expected.contractAddress).toLowerCase()) {
    throw new Error("Recovery execution refused: canonical proof contains inconsistent snapshot metadata.");
  }

  return {
    ...values,
    contractAddress: contractAddress.toLowerCase(),
    canonicalHeadHash: canonicalHeadHash.toLowerCase()
  };
}

function assertSameProofSnapshot(first, next) {
  const fields = [
    "chainId",
    "contractAddress",
    "ancestorBlock",
    "stableHead",
    "finalityDepth",
    "canonicalHeadNumber",
    "canonicalHeadHash",
    "scannedFromBlock",
    "scannedThroughBlock"
  ];

  if (fields.some(field => first[field] !== next[field])) {
    throw new Error("Recovery execution refused: operations do not share the same canonical chain snapshot.");
  }
}
function quote(identifier) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(identifier)) throw new Error("Unsafe SQL identifier.");
  return '"' + identifier + '"';
}

function rowByKey(db, tableName, rowKey) {
  const keys = Object.keys(rowKey);
  return db.prepare(
    "SELECT * FROM " + quote(tableName) + " WHERE " +
    keys.map(key => quote(key) + "=?").join(" AND ") + " LIMIT 2"
  ).all(...keys.map(key => rowKey[key]));
}

function assertProjection(actual, expected, fields, label) {
  if (!actual || fields.some(field => (actual[field] ?? null) !== (expected[field] ?? null))) {
    throw new Error("Recovery execution aborted: " + label + " changed after planning.");
  }
}

function applyStep(db, step) {
  const allowed = TABLE_COLUMNS[step.tableName];
  if (!allowed || step.fieldMask.some(field => !allowed.has(field))) {
    throw new Error("Recovery execution rejected a non-allowlisted effect.");
  }
  const rows = rowByKey(db, step.tableName, step.rowKey);
  if (rows.length > 1) throw new Error("Recovery execution found a non-unique row key.");
  const current = rows[0] || null;
  const fields = step.fieldMask;

  if (step.action === "PRESERVE_AUDIT_ROW") {
    if (!current) throw new Error("Recovery execution cannot preserve a missing audit row.");
    assertProjection(current, step.expectedAfter, fields, "preserved audit row");
    return;
  }

  if (step.expectedAfter === null) {
    if (current) throw new Error("Recovery execution expected a deleted row, but it exists.");
  } else {
    assertProjection(current, step.expectedAfter, fields, "row after-image");
  }

  if (step.action === "DELETE_INSERTED_ROW") {
    if (!current) throw new Error("Recovery execution cannot delete a missing inserted row.");
    const keys = Object.keys(step.rowKey);
    db.prepare("DELETE FROM " + quote(step.tableName) + " WHERE " +
      keys.map(key => quote(key) + "=?").join(" AND ")).run(...keys.map(key => step.rowKey[key]));
    return;
  }

  if (step.action === "RESTORE_DELETED_ROW") {
    const image = step.restoreBefore;
    if (!image || Object.keys(image).length !== fields.length) {
      throw new Error("Recovery execution rejected an incomplete deleted-row before-image.");
    }
    const columns = Object.keys(image);
    db.prepare("INSERT INTO " + quote(step.tableName) + " (" +
      columns.map(quote).join(",") + ") VALUES (" + columns.map(() => "?").join(",") + ")")
      .run(...columns.map(column => image[column]));
    return;
  }

  if (step.action === "RESTORE_BEFORE_IMAGE") {
    if (!current) throw new Error("Recovery execution cannot update a missing row.");
    const values = fields.map(field => step.restoreBefore[field] ?? null);
    const keys = Object.keys(step.rowKey);
    db.prepare("UPDATE " + quote(step.tableName) + " SET " +
      fields.map(field => quote(field) + "=?").join(",") + " WHERE " +
      keys.map(key => quote(key) + "=?").join(" AND "))
      .run(...values, ...keys.map(key => step.rowKey[key]));
    return;
  }
  throw new Error("Recovery execution rejected an unknown recovery action.");
}

/**
 * Execute a previously planned reorg reversal only after a caller supplies
 * independently verified orphan proofs for every operation. The proof callback
 * must return ORPHANED_PROVEN and bind the exact transaction, chain, contract,
 * ancestor and stable canonical head. No implicit/missing-receipt inference.
 *
 * This executor restores application rows only. It never sends blockchain
 * transactions and never deletes audit evidence.
 */
async function executeReorgRecovery(db, options = {}) {
  const { operationIds, chainId, contractAddress, ancestorBlock, verifyOrphanProof } = options;
  if (typeof verifyOrphanProof !== "function") {
    throw new Error("Recovery execution requires an explicit canonical orphan-proof verifier.");
  }

  const initialPlan = buildReorgRecoveryPlan(db, { operationIds, chainId, contractAddress, ancestorBlock });
  const proofs = new Map();
  let sharedSnapshot = null;

  for (const operation of initialPlan.operationOrder) {
    const proof = await verifyOrphanProof(operation, {
      chainId, contractAddress, ancestorBlock
    });

    if (!proof || proof.classification !== "ORPHANED_PROVEN" ||
        typeof proof.txHash !== "string" ||
        proof.txHash.toLowerCase() !== operation.txHash.toLowerCase()) {
      throw new Error("Recovery execution refused: canonical orphan proof is missing, incomplete or mismatched.");
    }

    const snapshot = normalizeProofSnapshot(proof, {
      chainId, contractAddress, ancestorBlock
    });

    if (snapshot.stableHead <= Number(operation.blockNumber)) {
      throw new Error("Recovery execution refused: canonical orphan proof does not cover the operation block.");
    }

    if (sharedSnapshot === null) {
      sharedSnapshot = snapshot;
    } else {
      assertSameProofSnapshot(sharedSnapshot, snapshot);
    }

    proofs.set(Number(operation.operationId), proof);
  }
  const execute = db.transaction(() => {
    // Rebuild inside the write transaction. This rechecks journal hashes,
    // dependency ordering and every current after-image against concurrent edits.
    const freshPlan = buildReorgRecoveryPlan(db, { operationIds, chainId, contractAddress, ancestorBlock });
    if (freshPlan.effectCount !== initialPlan.effectCount ||
        freshPlan.operationOrder.length !== initialPlan.operationOrder.length) {
      throw new Error("Recovery execution aborted because the recovery plan changed.");
    }

    // Keep the operation row as the durable transaction/audit anchor. Reversing
    // its submission fields would erase txHash/chain coordinates and make later
    // canonical re-inclusion detection impossible. Validate the live coordinates,
    // then reverse only the associated business projections.
    for (const operation of freshPlan.operationOrder) {
      const row = db.prepare("SELECT status,txHash,chainId,blockNumber,logIndex FROM blockchain_operations WHERE id=?")
        .get(operation.operationId);
      if (!row || row.status !== "REORG_REVIEW_REQUIRED" ||
          String(row.txHash || "").toLowerCase() !== operation.txHash.toLowerCase() ||
          Number(row.chainId) !== Number(chainId) ||
          Number(row.blockNumber) !== Number(operation.blockNumber) ||
          Number(row.logIndex) !== Number(operation.logIndex)) {
        throw new Error("Recovery execution aborted because the operation audit anchor or receipt coordinates changed.");
      }
    }
    for (const step of freshPlan.steps) {
      if (step.tableName !== "blockchain_operations") applyStep(db, step);
    }

    const mark = db.prepare(
      "UPDATE blockchain_operations SET status='REORG_REVERSED',errorMessage=?,updatedAt=CURRENT_TIMESTAMP WHERE id=?"
    );
    const journal = db.prepare(
      "UPDATE blockchain_operation_journals SET state='REVERSED',updatedAt=CURRENT_TIMESTAMP WHERE operationId=? AND state IN ('APPLIED','QUARANTINED')"
    );
    const hasTable = name => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
    for (const operation of freshPlan.operationOrder) {
      const result = mark.run(
        "Canonical reorganisation proven; application effects restored. Original transaction retained for audit.",
        operation.operationId
      );
      if (result.changes !== 1) throw new Error("Recovery execution aborted because an operation was not quarantined.");
      const journalResult = journal.run(operation.operationId);
      if (journalResult.changes !== 1) throw new Error("Recovery execution aborted because its journal state changed.");
      if (hasTable("blockchain_reorg_incidents")) {
        db.prepare("UPDATE blockchain_reorg_incidents SET status='RECOVERED' WHERE chainId=? AND lower(contractAddress)=lower(?) AND lower(txHash)=lower(?) AND blockNumber=?")
          .run(chainId, contractAddress, operation.txHash, operation.blockNumber);
      }
      if (hasTable("blockchain_indexer_events")) {
        db.prepare("UPDATE blockchain_indexer_events SET status='REORG_REVERSED' WHERE chainId=? AND lower(contractAddress)=lower(?) AND lower(txHash)=lower(?) AND blockNumber>? AND status='REORG_REVIEW_REQUIRED'")
          .run(chainId, contractAddress, operation.txHash, ancestorBlock);
      }
    }
    if (hasTable("blockchain_indexer_blocks")) {
      db.prepare("DELETE FROM blockchain_indexer_blocks WHERE chainId=? AND lower(contractAddress)=lower(?) AND blockNumber>?")
        .run(chainId, contractAddress, ancestorBlock);
    }
    if (hasTable("blockchain_indexer_state")) {
      db.prepare("UPDATE blockchain_indexer_state SET lastBlock=?,updatedAt=CURRENT_TIMESTAMP WHERE chainId=? AND lower(contractAddress)=lower(?)")
        .run(ancestorBlock, chainId, contractAddress);
    }
    return {
      mode: "EXECUTED",
      writesPerformed: true,
      operationsReversed: freshPlan.operationOrder.map(item => item.operationId),
      preservedAuditEffectCount: freshPlan.preservedAuditEffectCount,
      effectCount: freshPlan.effectCount,
      proofs: [...proofs.values()]
    };
  });

  return execute.immediate();
}

async function recoverOrphanedOperations(db, provider, options = {}) {
  return executeReorgRecovery(db, {
    ...options,
    verifyOrphanProof: (operation, proofOptions) => proveOrphanedTransaction(
      provider,
      operation,
      { ...proofOptions, finalityDepth: options.finalityDepth, maxScanBlocks: options.maxScanBlocks }
    )
  });
}

module.exports = { executeReorgRecovery, recoverOrphanedOperations };
