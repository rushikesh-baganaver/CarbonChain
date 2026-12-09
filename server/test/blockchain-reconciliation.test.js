const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const {
  createBlockchainTransactionTable,
  createTransactionIntent,
  transitionTransaction
} = require("../blockchain-transactions");
const { reconcileSubmittedTransactions } = require("../blockchain-reconciliation");

const HASH = "0x" + "a".repeat(64);
const ORIGINAL_FETCH = global.fetch;
const ORIGINAL_RPC = process.env.BLOCKCHAIN_RPC_URL;
const ORIGINAL_CHAIN = process.env.BLOCKCHAIN_CHAIN_ID;
const ORIGINAL_CONFIRMATIONS = process.env.BLOCKCHAIN_CONFIRMATIONS;

function setup() {
  const db = new Database(":memory:");
  createBlockchainTransactionTable(db);
  return db;
}

function addSubmitted(db, overrides = {}) {
  const { transaction } = createTransactionIntent(db, {
    operation: "CREDIT_ISSUANCE",
    idempotencyKey: "issue-project-42-0001",
    projectId: 42,
    chainId: 31337,
    amount: "50",
    payloadHash: HASH,
    ...overrides
  });
  return transitionTransaction(db, transaction.id, "SUBMITTED", { transactionHash: HASH });
}

function mockRpc({ latest = "0x70", receipt = null, chainId = "0x7a69" } = {}) {
  global.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    let result;
    if (request.method === "eth_chainId") result = chainId;
    else if (request.method === "eth_blockNumber") result = latest;
    else if (request.method === "eth_getTransactionReceipt") result = receipt;
    else throw new Error("Unexpected RPC method " + request.method);
    return { ok: true, json: async () => ({ jsonrpc: "2.0", id: request.id, result }) };
  };
}

test.beforeEach(() => {
  process.env.BLOCKCHAIN_RPC_URL = "http://127.0.0.1:8545";
  process.env.BLOCKCHAIN_CHAIN_ID = "31337";
  process.env.BLOCKCHAIN_CONFIRMATIONS = "1";
});

test.after(() => {
  global.fetch = ORIGINAL_FETCH;
  for (const [key, original] of [
    ["BLOCKCHAIN_RPC_URL", ORIGINAL_RPC],
    ["BLOCKCHAIN_CHAIN_ID", ORIGINAL_CHAIN],
    ["BLOCKCHAIN_CONFIRMATIONS", ORIGINAL_CONFIRMATIONS]
  ]) {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
});

test("leaves submitted transaction pending when no receipt exists", async () => {
  const db = setup();
  addSubmitted(db);
  mockRpc({ receipt: null });
  const result = await reconcileSubmittedTransactions(db);
  assert.equal(result.checked, 1);
  assert.equal(result.pending, 1);
  assert.equal(db.prepare("SELECT status FROM blockchain_transactions").get().status, "SUBMITTED");
  db.close();
});

test("confirms a successful receipt after the required confirmations", async () => {
  const db = setup();
  const submitted = addSubmitted(db);
  mockRpc({
    latest: "0x70",
    receipt: { transactionHash: HASH, blockNumber: "0x64", gasUsed: "0x5208", status: "0x1" }
  });
  const result = await reconcileSubmittedTransactions(db, { minConfirmations: 12 });
  assert.equal(result.confirmed, 1);
  const record = db.prepare("SELECT * FROM blockchain_transactions WHERE id = ?").get(submitted.id);
  assert.equal(record.status, "CONFIRMED");
  assert.equal(record.blockNumber, "100");
  assert.equal(record.gasUsed, "21000");
  assert.equal(record.receiptStatus, 1);
  db.close();
});

test("waits when the successful receipt has too few confirmations", async () => {
  const db = setup();
  addSubmitted(db);
  mockRpc({
    latest: "0x65",
    receipt: { transactionHash: HASH, blockNumber: "0x64", gasUsed: "0x5208", status: "0x1" }
  });
  const result = await reconcileSubmittedTransactions(db, { minConfirmations: 3 });
  assert.equal(result.awaitingConfirmations, 1);
  assert.equal(db.prepare("SELECT status FROM blockchain_transactions").get().status, "SUBMITTED");
  db.close();
});

test("marks a mined reverted transaction failed with receipt metadata", async () => {
  const db = setup();
  addSubmitted(db);
  mockRpc({
    receipt: { transactionHash: HASH, blockNumber: "0x64", gasUsed: "0x7a12", status: "0x0" }
  });
  const result = await reconcileSubmittedTransactions(db);
  assert.equal(result.failed, 1);
  const record = db.prepare("SELECT * FROM blockchain_transactions").get();
  assert.equal(record.status, "FAILED");
  assert.equal(record.receiptStatus, 0);
  assert.equal(record.blockNumber, "100");
  assert.match(record.errorMessage, /reverted/);
  db.close();
});

test("waits for finality before marking a reverted receipt failed", async () => {
  const db = setup();
  addSubmitted(db);
  mockRpc({
    latest: "0x65",
    receipt: { transactionHash: HASH, blockNumber: "0x64", gasUsed: "0x5208", status: "0x0" }
  });
  const result = await reconcileSubmittedTransactions(db, { minConfirmations: 3 });
  assert.equal(result.awaitingConfirmations, 1);
  assert.equal(db.prepare("SELECT status FROM blockchain_transactions").get().status, "SUBMITTED");
  db.close();
});

test("rejects a mismatched RPC chain before checking receipts", async () => {
  const db = setup();
  addSubmitted(db);
  mockRpc({ chainId: "0x1" });
  await assert.rejects(reconcileSubmittedTransactions(db), /chain ID mismatch/);
  assert.equal(db.prepare("SELECT status FROM blockchain_transactions").get().status, "SUBMITTED");
  db.close();
});

test("rejects a receipt for a different transaction hash", async () => {
  const db = setup();
  addSubmitted(db);
  mockRpc({
    receipt: { transactionHash: "0x" + "b".repeat(64), blockNumber: "0x64", gasUsed: "0x5208", status: "0x1" }
  });
  await assert.rejects(reconcileSubmittedTransactions(db), /different transaction hash/);
  db.close();
});

test("skips records without a matching chain ID", async () => {
  const db = setup();
  addSubmitted(db, { chainId: null, idempotencyKey: "issue-project-42-0002" });
  mockRpc({ receipt: null });
  const result = await reconcileSubmittedTransactions(db);
  assert.equal(result.skipped, 1);
  assert.equal(result.pending, 0);
  db.close();
});
