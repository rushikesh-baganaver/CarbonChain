const crypto = require("node:crypto");

const OPERATIONS = new Set([
  "PROJECT_REGISTRATION",
  "PROJECT_VERIFICATION",
  "CREDIT_ISSUANCE",
  "CREDIT_TRANSFER",
  "CREDIT_RETIREMENT",
  "PROJECT_DEACTIVATION",
  "CONTRACT_ROLE_GRANT",
  "CONTRACT_ROLE_REVOKE"
]);
const STATUSES = new Set(["PENDING", "SUBMITTED", "CONFIRMED", "FAILED"]);

const AMOUNT_OPERATIONS = new Set(["CREDIT_ISSUANCE", "CREDIT_TRANSFER", "CREDIT_RETIREMENT"]);

function validOptionalAddress(value, fieldName) {
  if (value == null || value === "") return null;
  const address = String(value).trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) throw new TypeError(`${fieldName} must be a valid EVM address.`);
  return address;
}

function createBlockchainTransactionTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS blockchain_transactions (
      id TEXT PRIMARY KEY,
      idempotencyKey TEXT NOT NULL UNIQUE,
      operation TEXT NOT NULL,
      projectId INTEGER,
      chainId INTEGER,
      fromAddress TEXT,
      toAddress TEXT,
      amount TEXT,
      payloadHash TEXT NOT NULL,
      transactionHash TEXT UNIQUE,
      blockNumber TEXT,
      gasUsed TEXT,
      receiptStatus INTEGER,
      status TEXT NOT NULL DEFAULT 'PENDING',
      errorMessage TEXT,
      createdBy INTEGER,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      submittedAt TEXT,
      confirmedAt TEXT,
      updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_blockchain_transactions_project
      ON blockchain_transactions(projectId, createdAt DESC);
    CREATE INDEX IF NOT EXISTS idx_blockchain_transactions_status
      ON blockchain_transactions(status, createdAt DESC);
  `);
  const columns = db.prepare("PRAGMA table_info(blockchain_transactions)").all();
  if (!columns.some(column => column.name === "blockNumber")) db.exec("ALTER TABLE blockchain_transactions ADD COLUMN blockNumber TEXT");
  if (!columns.some(column => column.name === "gasUsed")) db.exec("ALTER TABLE blockchain_transactions ADD COLUMN gasUsed TEXT");
  if (!columns.some(column => column.name === "receiptStatus")) db.exec("ALTER TABLE blockchain_transactions ADD COLUMN receiptStatus INTEGER");
}

function createTransactionIntent(db, input) {
  if (!input || typeof input !== "object") throw new TypeError("Transaction input is required.");
  const operation = String(input.operation || "").trim().toUpperCase();
  if (!OPERATIONS.has(operation)) throw new TypeError("Unsupported blockchain operation.");
  const idempotencyKey = String(input.idempotencyKey || "").trim();
  if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    throw new TypeError("Idempotency key must contain between 8 and 128 characters.");
  }
  const payloadHash = String(input.payloadHash || "").trim().toLowerCase();
  if (!/^0x[a-f0-9]{64}$/.test(payloadHash)) throw new TypeError("payloadHash must be a 32-byte hex hash.");
  const chainId = input.chainId == null ? null : Number(input.chainId);
  if (chainId !== null && (!Number.isSafeInteger(chainId) || chainId <= 0)) {
    throw new TypeError("chainId must be a positive safe integer.");
  }
  const projectId = input.projectId == null ? null : Number(input.projectId);
  if (projectId !== null && (!Number.isSafeInteger(projectId) || projectId <= 0)) {
    throw new TypeError("projectId must be a positive safe integer.");
  }
  const fromAddress = validOptionalAddress(input.fromAddress, "fromAddress");
  const toAddress = validOptionalAddress(input.toAddress, "toAddress");
  const amount = input.amount == null ? null : String(input.amount).trim();
  if (AMOUNT_OPERATIONS.has(operation) && (!amount || !/^[1-9]\d*$/.test(amount))) {
    throw new TypeError("Credit operations require a positive whole-number amount.");
  }
  if (input.createdBy != null && (!Number.isSafeInteger(Number(input.createdBy)) || Number(input.createdBy) <= 0)) {
    throw new TypeError("createdBy must be a positive safe integer.");
  }

  const existing = db.prepare("SELECT * FROM blockchain_transactions WHERE idempotencyKey = ?").get(idempotencyKey);
  if (existing) {
    if (existing.operation !== operation || existing.payloadHash !== payloadHash ||
        existing.projectId !== projectId || existing.chainId !== chainId) {
      const error = new Error("Idempotency key was already used for a different transaction payload.");
      error.code = "IDEMPOTENCY_CONFLICT";
      throw error;
    }
    return { transaction: existing, created: false };
  }

  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO blockchain_transactions
      (id,idempotencyKey,operation,projectId,chainId,fromAddress,toAddress,amount,payloadHash,createdBy)
    VALUES (?,?,?,?,?,?,?,?,?,?)
  `).run(
    id, idempotencyKey, operation, projectId, chainId,
    input.fromAddress || null, input.toAddress || null,
    input.amount == null ? null : String(input.amount), payloadHash,
    input.createdBy == null ? null : Number(input.createdBy)
  );
  return { transaction: db.prepare("SELECT * FROM blockchain_transactions WHERE id = ?").get(id), created: true };
}

function transitionTransaction(db, id, nextStatus, details = {}) {
  const status = String(nextStatus || "").trim().toUpperCase();
  if (!STATUSES.has(status)) throw new TypeError("Unsupported transaction status.");
  const current = db.prepare("SELECT * FROM blockchain_transactions WHERE id = ?").get(String(id));
  if (!current) {
    const error = new Error("Blockchain transaction record was not found.");
    error.code = "NOT_FOUND";
    throw error;
  }
  if (current.status === status) {
    if (status === "SUBMITTED" && current.transactionHash !== details.transactionHash) {
      const error = new Error("Transaction is already submitted with a different hash.");
      error.code = "INVALID_TRANSITION";
      throw error;
    }
    return current;
  }
  const allowed = {
    PENDING: new Set(["SUBMITTED", "FAILED"]),
    SUBMITTED: new Set(["CONFIRMED", "FAILED"]),
    CONFIRMED: new Set(),
    FAILED: new Set()
  };
  if (!allowed[current.status].has(status)) {
    const error = new Error(`Cannot move transaction from ${current.status} to ${status}.`);
    error.code = "INVALID_TRANSITION";
    throw error;
  }
  const transactionHash = details.transactionHash == null ? null : String(details.transactionHash).trim();
  if (status === "SUBMITTED" && !/^0x[a-fA-F0-9]{64}$/.test(transactionHash || "")) {
    throw new TypeError("A valid transaction hash is required when marking a transaction submitted.");
  }
  if (status === "CONFIRMED" && current.status !== "SUBMITTED") {
    throw new Error("Only submitted transactions can be confirmed.");
  }
  const errorMessage = status === "FAILED"
    ? String(details.errorMessage || "Transaction failed.").slice(0, 1000)
    : null;
  db.prepare(`
    UPDATE blockchain_transactions
    SET status = ?,
        transactionHash = COALESCE(?, transactionHash),
        errorMessage = ?,
        blockNumber = COALESCE(?, blockNumber),
        gasUsed = COALESCE(?, gasUsed),
        receiptStatus = COALESCE(?, receiptStatus),
        submittedAt = CASE WHEN ? = 'SUBMITTED' THEN CURRENT_TIMESTAMP ELSE submittedAt END,
        confirmedAt = CASE WHEN ? = 'CONFIRMED' THEN CURRENT_TIMESTAMP ELSE confirmedAt END,
        updatedAt = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(
    status, transactionHash, errorMessage,
    details.blockNumber == null ? null : String(details.blockNumber),
    details.gasUsed == null ? null : String(details.gasUsed),
    details.receiptStatus == null ? null : Number(details.receiptStatus),
    status, status, String(id)
  );
  return db.prepare("SELECT * FROM blockchain_transactions WHERE id = ?").get(String(id));
}

function listBlockchainTransactions(db, { limit = 50, offset = 0, status, projectId } = {}) {
  const safeLimit = Math.min(100, Math.max(1, Number.isInteger(Number(limit)) ? Number(limit) : 50));
  const safeOffset = Math.max(0, Number.isInteger(Number(offset)) ? Number(offset) : 0);
  const clauses = [];
  const params = [];
  if (status) {
    const normalized = String(status).toUpperCase();
    if (!STATUSES.has(normalized)) throw new TypeError("Invalid transaction status filter.");
    clauses.push("status = ?");
    params.push(normalized);
  }
  if (projectId !== undefined && projectId !== null && projectId !== "") {
    const parsedProjectId = Number(projectId);
    if (!Number.isSafeInteger(parsedProjectId) || parsedProjectId <= 0) throw new TypeError("Invalid projectId filter.");
    clauses.push("projectId = ?");
    params.push(parsedProjectId);
  }
  const where = clauses.length ? "WHERE " + clauses.join(" AND ") : "";
  const rows = db.prepare(`SELECT * FROM blockchain_transactions ${where} ORDER BY createdAt DESC, rowid DESC LIMIT ? OFFSET ?`)
    .all(...params, safeLimit, safeOffset);
  const total = db.prepare(`SELECT COUNT(*) AS count FROM blockchain_transactions ${where}`).get(...params).count;
  return { transactions: rows, total, limit: safeLimit, offset: safeOffset };
}

module.exports = {
  createBlockchainTransactionTable,
  createTransactionIntent,
  transitionTransaction,
  listBlockchainTransactions
};
