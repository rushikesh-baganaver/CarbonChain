const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyOperationReceipt } = require("../blockchain-operation-receipt-verifier");

const TX = "0x" + "ab".repeat(32);
const BLOCK = "0x" + "cd".repeat(32);
const OTHER_BLOCK = "0x" + "ef".repeat(32);
const operation = { txHash: TX, blockNumber: 105, blockHash: BLOCK, transactionIndex: 2 };

function provider({ receipt = null, transaction = null, block = { hash: BLOCK }, chainId = 31337 } = {}) {
  return {
    async getNetwork() { return { chainId: BigInt(chainId) }; },
    async getTransactionReceipt() { return receipt; },
    async getTransaction() { return transaction; },
    async getBlock() { return block; }
  };
}

test("missing receipt with a known transaction is pending, never orphaned", async () => {
  const result = await classifyOperationReceipt(provider({ transaction: { hash: TX } }), operation,
    { chainId: 31337, ancestorBlock: 100 });
  assert.equal(result.classification, "PENDING_OR_UNMINED");
  assert.equal(result.safeToRecover, false);
  assert.equal(result.writesPerformed, false);
});

test("missing receipt and transaction is still not proof of orphaning", async () => {
  const result = await classifyOperationReceipt(provider(), operation, { chainId: 31337, ancestorBlock: 100 });
  assert.equal(result.classification, "NOT_FOUND_UNPROVEN");
  assert.equal(result.safeToRecover, false);
});

test("a receipt whose block hash matches the canonical block is retained", async () => {
  const receipt = { hash: TX, blockNumber: 105, blockHash: BLOCK, index: 2, status: 1 };
  const result = await classifyOperationReceipt(provider({ receipt }), operation, { chainId: 31337, ancestorBlock: 100 });
  assert.equal(result.classification, "CANONICAL_RECEIPT_PRESENT");
  assert.equal(result.observed.transactionIndex, 2);
  assert.equal(result.writesPerformed, false);
});

test("a transaction re-included at a new canonical location is identified", async () => {
  const receipt = { hash: TX, blockNumber: 108, blockHash: OTHER_BLOCK, index: 4, status: 1 };
  const result = await classifyOperationReceipt(provider({ receipt, block: { hash: OTHER_BLOCK } }), operation,
    { chainId: 31337, ancestorBlock: 100 });
  assert.equal(result.classification, "REINCLUDED_CANONICALLY");
  assert.equal(result.safeToRecover, false);
});

test("a canonically reverted receipt is distinguished from an orphan", async () => {
  const receipt = { hash: TX, blockNumber: 105, blockHash: BLOCK, index: 2, status: 0 };
  const result = await classifyOperationReceipt(provider({ receipt }), operation, { chainId: 31337, ancestorBlock: 100 });
  assert.equal(result.classification, "CANONICALLY_REVERTED");
  assert.equal(result.safeToRecover, false);
});

test("receipt is rejected when its block hash is no longer canonical", async () => {
  const receipt = { hash: TX, blockNumber: 105, blockHash: BLOCK, index: 2, status: 1 };
  const result = await classifyOperationReceipt(provider({ receipt, block: { hash: OTHER_BLOCK } }), operation,
    { chainId: 31337, ancestorBlock: 100 });
  assert.equal(result.classification, "RECEIPT_BLOCK_NOT_CANONICAL");
});

test("wrong chain and receipt identity mismatch fail closed", async () => {
  const wrongChain = await classifyOperationReceipt(provider({ chainId: 1 }), operation,
    { chainId: 31337, ancestorBlock: 100 });
  assert.equal(wrongChain.classification, "WRONG_CHAIN");

  const mismatch = await classifyOperationReceipt(provider({
    receipt: { hash: "0x" + "11".repeat(32), blockNumber: 105, blockHash: BLOCK, status: 1 }
  }), operation, { chainId: 31337, ancestorBlock: 100 });
  assert.equal(mismatch.classification, "RECEIPT_IDENTITY_MISMATCH");
});

test("does not permit recovery for receipts at or before the common ancestor", async () => {
  const receipt = { hash: TX, blockNumber: 99, blockHash: BLOCK, index: 2, status: 1 };
  const result = await classifyOperationReceipt(provider({ receipt }), operation, { chainId: 31337, ancestorBlock: 100 });
  assert.equal(result.classification, "CANONICAL_AT_OR_BEFORE_ANCESTOR");
  assert.equal(result.safeToRecover, false);
});

test("validates required operation, chain, and ancestor inputs", async () => {
  await assert.rejects(() => classifyOperationReceipt(provider(), {}, { chainId: 31337, ancestorBlock: 100 }),
    /valid transaction hash/);
  await assert.rejects(() => classifyOperationReceipt(provider(), operation, { chainId: 0, ancestorBlock: 100 }),
    /valid expected chain ID/);
});
