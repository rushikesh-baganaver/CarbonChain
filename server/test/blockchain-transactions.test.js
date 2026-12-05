const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const {
  createBlockchainTransactionTable,
  createTransactionIntent,
  transitionTransaction,
  listBlockchainTransactions
} = require("../blockchain-transactions");

const HASH_A = "0x" + "a".repeat(64);
const HASH_B = "0x" + "b".repeat(64);

function setup() {
  const db = new Database(":memory:");
  createBlockchainTransactionTable(db);
  return db;
}

function intent(overrides = {}) {
  return {
    operation: "CREDIT_ISSUANCE",
    idempotencyKey: "issue-project-42-001",
    projectId: 42,
    chainId: 11155111,
    amount: "100",
    payloadHash: HASH_A,
    createdBy: 7,
    ...overrides
  };
}

test("creates a pending transaction intent", () => {
  const db = setup();
  const result = createTransactionIntent(db, intent());
  assert.equal(result.created, true);
  assert.equal(result.transaction.status, "PENDING");
  assert.equal(result.transaction.operation, "CREDIT_ISSUANCE");
  assert.equal(result.transaction.projectId, 42);
  assert.equal(result.transaction.amount, "100");
  db.close();
});

test("same idempotency key and payload returns existing record", () => {
  const db = setup();
  const first = createTransactionIntent(db, intent());
  const second = createTransactionIntent(db, intent());
  assert.equal(second.created, false);
  assert.equal(second.transaction.id, first.transaction.id);
  db.close();
});

test("rejects reuse of idempotency key with a different payload", () => {
  const db = setup();
  createTransactionIntent(db, intent());
  assert.throws(
    () => createTransactionIntent(db, intent({ payloadHash: HASH_B })),
    error => error.code === "IDEMPOTENCY_CONFLICT"
  );
  db.close();
});

test("validates operation, idempotency key and payload hash", () => {
  const db = setup();
  assert.throws(() => createTransactionIntent(db, intent({ operation: "UNKNOWN" })), /Unsupported/);
  assert.throws(() => createTransactionIntent(db, intent({ idempotencyKey: "short" })), /Idempotency key/);
  assert.throws(() => createTransactionIntent(db, intent({ payloadHash: "0x1234" })), /payloadHash/);
  db.close();
});

test("validates optional EVM addresses and whole-number credit amounts", () => {
  const db = setup();
  assert.throws(() => createTransactionIntent(db, intent({ fromAddress: "not-an-address" })), /valid EVM address/);
  assert.throws(() => createTransactionIntent(db, intent({ amount: "1.5" })), /positive whole-number amount/);
  assert.throws(() => createTransactionIntent(db, intent({ amount: "0" })), /positive whole-number amount/);
  db.close();
});

test("requires a transaction hash when moving to submitted", () => {
  const db = setup();
  const { transaction } = createTransactionIntent(db, intent());
  assert.throws(() => transitionTransaction(db, transaction.id, "SUBMITTED"), /transaction hash/);
  db.close();
});

test("supports pending to submitted to confirmed", () => {
  const db = setup();
  const { transaction } = createTransactionIntent(db, intent());
  const submitted = transitionTransaction(db, transaction.id, "SUBMITTED", { transactionHash: HASH_B });
  assert.equal(submitted.status, "SUBMITTED");
  assert.equal(submitted.transactionHash, HASH_B);
  const confirmed = transitionTransaction(db, transaction.id, "CONFIRMED");
  assert.equal(confirmed.status, "CONFIRMED");
  assert.ok(confirmed.submittedAt);
  assert.ok(confirmed.confirmedAt);
  db.close();
});

test("supports failure from pending or submitted but not terminal transitions", () => {
  const db = setup();
  const first = createTransactionIntent(db, intent()).transaction;
  const failed = transitionTransaction(db, first.id, "FAILED", { errorMessage: "RPC unavailable" });
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.errorMessage, "RPC unavailable");
  assert.throws(() => transitionTransaction(db, first.id, "PENDING"), error => error.code === "INVALID_TRANSITION");

  const second = createTransactionIntent(db, intent({ idempotencyKey: "issue-project-42-002" })).transaction;
  transitionTransaction(db, second.id, "SUBMITTED", { transactionHash: HASH_B });
  const failedAfterSubmit = transitionTransaction(db, second.id, "FAILED", { errorMessage: "Reverted" });
  assert.equal(failedAfterSubmit.status, "FAILED");
  db.close();
});

test("does not allow a submitted record to be silently assigned a different hash", () => {
  const db = setup();
  const { transaction } = createTransactionIntent(db, intent());
  transitionTransaction(db, transaction.id, "SUBMITTED", { transactionHash: HASH_B });
  assert.throws(
    () => transitionTransaction(db, transaction.id, "SUBMITTED", { transactionHash: HASH_A }),
    error => error.code === "INVALID_TRANSITION"
  );
  db.close();
});

test("lists records with status and project filters and bounded pagination", () => {
  const db = setup();
  const first = createTransactionIntent(db, intent());
  transitionTransaction(db, first.transaction.id, "SUBMITTED", { transactionHash: HASH_B });
  transitionTransaction(db, first.transaction.id, "CONFIRMED");
  createTransactionIntent(db, intent({ idempotencyKey: "issue-project-43-001", projectId: 43 }));
  const result = listBlockchainTransactions(db, { status: "CONFIRMED", projectId: 42, limit: 500 });
  assert.equal(result.total, 1);
  assert.equal(result.transactions.length, 1);
  assert.equal(result.limit, 100);
  assert.equal(result.transactions[0].projectId, 42);
  db.close();
});

test("rejects invalid transaction status filters and unknown records", () => {
  const db = setup();
  assert.throws(() => listBlockchainTransactions(db, { status: "MAYBE" }), /Invalid transaction status/);
  assert.throws(() => transitionTransaction(db, "missing-id", "FAILED"), error => error.code === "NOT_FOUND");
  db.close();
});
