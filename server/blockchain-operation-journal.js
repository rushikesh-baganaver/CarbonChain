const crypto = require("node:crypto");

const SCHEMA_VERSION = 1;
const TABLE_COLUMNS = Object.freeze({
  projects: new Set([
    "id", "blockchainProjectRef", "blockchainRegistrationStatus", "blockchainRegistrationTxHash",
    "blockchainRegistrationBlockNumber", "blockchainRegistrationLogIndex", "blockchainTokenId",
    "blockchainChainId", "blockchainContractAddress", "status", "blockchainVerificationStatus",
    "blockchainVerificationHash", "blockchainVerificationTxHash", "blockchainVerificationBlockNumber",
    "blockchainVerificationLogIndex", "tokenizedCredits", "retiredCredits", "issuedCredits"
  ]),
  blockchain_operations: new Set([
    "id", "status", "txHash", "chainId", "blockNumber", "logIndex", "errorMessage", "updatedAt"
  ]),
  carbon_credits: new Set([
    "id", "projectId", "tokenId", "totalCredits", "availableCredits", "pricePerCredit", "status",
    "onchainTokenId", "chainId", "contractAddress", "issuanceTxHash"
  ]),
  credit_price_history: new Set(["id", "tokenId", "oldPrice", "newPrice", "changedBy", "reason"]),
  portfolio: new Set(["id", "userId", "tokenId", "creditsOwned", "totalSpent"]),
  retirement_requests: new Set([
    "id", "projectId", "userId", "tokenId", "credits", "status", "blockchainStatus",
    "retirementReference", "onchainReference", "retirementTxHash", "retirementChainId", "retirementBlockNumber"
  ]),
  retirements: new Set([
    "id", "projectId", "userId", "tokenId", "credits", "amount", "reason", "retirementReference",
    "retiredAt", "onchainReference", "txHash", "chainId", "blockNumber", "logIndex", "contractAddress"
  ]),
  trades: new Set([
    "id", "userId", "tokenId", "credits", "pricePerCredit", "totalAmount", "estimatedValue",
    "type", "paymentStatus", "txHash", "chainId"
  ]),
  notifications: new Set(["id", "userId", "projectId", "tokenId", "type", "title", "message"])
});
const PHASES = new Set(["INTENT", "SUBMISSION", "CONFIRMATION", "FAILURE"]);

function canonical(value) {
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.keys(value).sort().reduce((out, key) => {
      out[key] = canonical(value[key]);
      return out;
    }, {});
  }
  return value;
}

function digest(value) {
  return crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

function ensureSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS blockchain_operation_journals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operationId INTEGER NOT NULL UNIQUE,
      schemaVersion INTEGER NOT NULL,
      operationType TEXT NOT NULL,
      chainId INTEGER,
      contractAddress TEXT,
      txHash TEXT,
      blockNumber INTEGER,
      logIndex INTEGER,
      state TEXT NOT NULL DEFAULT 'CAPTURING'
        CHECK(state IN ('CAPTURING','APPLIED','REVERSED','REPLAYED','QUARANTINED')),
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(operationId) REFERENCES blockchain_operations(id)
    );
    CREATE TABLE IF NOT EXISTS blockchain_operation_effect_rows (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      journalId INTEGER NOT NULL,
      sequence INTEGER NOT NULL,
      phase TEXT NOT NULL CHECK(phase IN ('INTENT','SUBMISSION','CONFIRMATION','FAILURE')),
      tableName TEXT NOT NULL,
      rowKeyJson TEXT NOT NULL,
      fieldMaskJson TEXT NOT NULL,
      beforeJson TEXT,
      afterJson TEXT,
      beforeHash TEXT NOT NULL,
      afterHash TEXT NOT NULL,
      effectKind TEXT NOT NULL CHECK(effectKind IN ('INSERT','UPDATE','DELETE')),
      dependencyGroup TEXT,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(journalId, sequence),
      FOREIGN KEY(journalId) REFERENCES blockchain_operation_journals(id) ON DELETE RESTRICT
    );
    CREATE INDEX IF NOT EXISTS idx_blockchain_effect_rows_journal
      ON blockchain_operation_effect_rows(journalId, sequence);
  `);
}

function ensureJournal(db, operation, metadata = {}) {
  ensureSchema(db);
  db.prepare(`
    INSERT INTO blockchain_operation_journals
      (operationId, schemaVersion, operationType, chainId, contractAddress, txHash, blockNumber, logIndex)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(operationId) DO NOTHING
  `).run(
    operation.id, SCHEMA_VERSION, operation.operationType,
    metadata.chainId ?? null, metadata.contractAddress ?? null,
    metadata.txHash ?? null, metadata.blockNumber ?? null, metadata.logIndex ?? null
  );
  const journal = db.prepare("SELECT * FROM blockchain_operation_journals WHERE operationId=?").get(operation.id);
  if (!journal || journal.operationType !== operation.operationType || journal.schemaVersion !== SCHEMA_VERSION) {
    throw new Error("Operation journal identity or schema version mismatch.");
  }
  return journal;
}

function recordEffect(db, operation, effect) {
  const journal = ensureJournal(db, operation, effect.metadata || {});
  const { phase, tableName, rowKey, before, after, effectKind = "UPDATE", dependencyGroup = null } = effect;
  if (!PHASES.has(phase)) throw new Error("Unsupported operation journal phase.");
  const allowed = TABLE_COLUMNS[tableName];
  if (!allowed) throw new Error("Operation journal table is not allowlisted.");
  const fields = Object.keys(effect.fields || {}).sort();
  if (!fields.length || fields.some((field) => !allowed.has(field))) {
    throw new Error("Operation journal field mask is empty or contains an unsupported column.");
  }
  if (!["INSERT", "UPDATE", "DELETE"].includes(effectKind)) throw new Error("Unsupported operation journal effect kind.");
  const beforeImage = before === null ? null : Object.fromEntries(fields.map((field) => [field, before?.[field] ?? null]));
  const afterImage = after === null ? null : Object.fromEntries(fields.map((field) => [field, after?.[field] ?? null]));
  const sequence = Number(db.prepare("SELECT COALESCE(MAX(sequence),0)+1 AS next FROM blockchain_operation_effect_rows WHERE journalId=?").get(journal.id).next);
  db.prepare(`
    INSERT INTO blockchain_operation_effect_rows
      (journalId, sequence, phase, tableName, rowKeyJson, fieldMaskJson, beforeJson, afterJson,
       beforeHash, afterHash, effectKind, dependencyGroup)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    journal.id, sequence, phase, tableName, JSON.stringify(canonical(rowKey)),
    JSON.stringify(fields), beforeImage === null ? null : JSON.stringify(canonical(beforeImage)),
    afterImage === null ? null : JSON.stringify(canonical(afterImage)),
    digest({ rowKey, fields, image: beforeImage }), digest({ rowKey, fields, image: afterImage }),
    effectKind, dependencyGroup
  );
  return journal.id;
}

function setReceiptMetadata(db, operationId, metadata, state = "APPLIED") {
  const result = db.prepare(`
    UPDATE blockchain_operation_journals
    SET chainId=?, contractAddress=?, txHash=?, blockNumber=?, logIndex=?,
        state=?, updatedAt=CURRENT_TIMESTAMP
    WHERE operationId=?
  `).run(
    metadata.chainId ?? null, metadata.contractAddress ?? null, metadata.txHash ?? null,
    metadata.blockNumber ?? null, metadata.logIndex ?? null, state, operationId
  );
  if (result.changes !== 1) throw new Error("Operation journal is missing while recording receipt metadata.");
}

module.exports = { SCHEMA_VERSION, TABLE_COLUMNS, ensureSchema, ensureJournal, recordEffect, setReceiptMetadata, digest };
