"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { proveOrphanedTransaction } = require("../blockchain-operation-orphan-proof");

const TX = "0x" + "aa".repeat(32);
const operation = { txHash: TX, blockNumber: 10 };

function hashFor(number) {
  return "0x" + Number(number).toString(16).padStart(64, "0");
}

function provider(overrides = {}) {
  const blocks = new Map();

  for (let number = 0; number <= 80; number++) {
    blocks.set(number, {
      number,
      hash: hashFor(number),
      parentHash: hashFor(number - 1),
      transactions: []
    });
  }

  return {
    async getNetwork() {
      return { chainId: 31337n };
    },

    async getBlockNumber() {
      return 80;
    },

    async getBlock(number, full) {
      return blocks.get(number) || null;
    },

    async getTransaction() {
      return null;
    },

    async getTransactionReceipt() {
      return null;
    },

    ...overrides
  };
}

const options = {
  chainId: 31337,
  contractAddress: "0x" + "cc".repeat(20),
  ancestorBlock: 20,
  finalityDepth: 12,
  maxScanBlocks: 100
};

test("proves absence on a continuous canonical chain", async () => {
  const result = await proveOrphanedTransaction(
    provider(),
    operation,
    options
  );

  assert.equal(result.classification, "ORPHANED_PROVEN");
  assert.equal(result.scannedFromBlock, 21);
  assert.equal(result.scannedThroughBlock, 68);
  assert.equal(result.canonicalHeadNumber, 80);
  assert.equal(result.safeToRecover, true);
});

test("refuses when transaction remains pending or receipt is present", async () => {
  const pending = await proveOrphanedTransaction(
    provider({
      async getTransaction() {
        return { hash: TX };
      }
    }),
    operation,
    options
  );

  assert.equal(pending.classification, "PENDING_OR_UNMINED");

  const receipt = await proveOrphanedTransaction(
    provider({
      async getTransactionReceipt() {
        return { transactionHash: TX };
      }
    }),
    operation,
    options
  );

  assert.equal(receipt.classification, "CANONICAL_RECEIPT_PRESENT");
});

test("refuses when transaction appears in a canonical block", async () => {
  const base = provider();

  const p = provider({
    async getBlock(number, full) {
      const block = await base.getBlock(number, full);

      if (number === 45) {
        return {
          ...block,
          transactions: [{ hash: TX }]
        };
      }

      return block;
    }
  });

  const result = await proveOrphanedTransaction(p, operation, options);

  assert.equal(result.classification, "CANONICAL_TRANSACTION_FOUND");
  assert.equal(result.safeToRecover, false);
});

test("refuses a broken parent-hash link", async () => {
  const base = provider();

  const p = provider({
    async getBlock(number, full) {
      const block = await base.getBlock(number, full);

      if (number === 40) {
        return {
          ...block,
          parentHash: hashFor(38)
        };
      }

      return block;
    }
  });

  await assert.rejects(
    () => proveOrphanedTransaction(p, operation, options),
    /parent-hash continuity failure/
  );
});

test("refuses a block with a missing parent hash", async () => {
  const base = provider();

  const p = provider({
    async getBlock(number, full) {
      const block = await base.getBlock(number, full);

      if (number === 40) {
        const { parentHash, ...withoutParent } = block;
        return withoutParent;
      }

      return block;
    }
  });

  await assert.rejects(
    () => proveOrphanedTransaction(p, operation, options),
    /invalid or incomplete header data/
  );
});

test("refuses an invalid ancestor block", async () => {
  const base = provider();

  const p = provider({
    async getBlock(number, full) {
      const block = await base.getBlock(number, full);

      if (number === 20) {
        return {
          ...block,
          hash: "invalid"
        };
      }

      return block;
    }
  });

  await assert.rejects(
    () => proveOrphanedTransaction(p, operation, options),
    /invalid or incomplete header data/
  );
});

test("refuses when the finality tail does not connect to the head", async () => {
  const base = provider();

  const p = provider({
    async getBlock(number, full) {
      const block = await base.getBlock(number, full);

      if (number === 75) {
        return {
          ...block,
          parentHash: hashFor(73)
        };
      }

      return block;
    }
  });

  await assert.rejects(
    () => proveOrphanedTransaction(p, operation, options),
    /parent-hash continuity failure/
  );
});

test("refuses insufficient finality and excessive scans", async () => {
  await assert.rejects(
    () => proveOrphanedTransaction(
      provider(),
      operation,
      { ...options, finalityDepth: 75 }
    ),
    /finality depth/
  );

  await assert.rejects(
    () => proveOrphanedTransaction(
      provider(),
      operation,
      { ...options, maxScanBlocks: 10 }
    ),
    /scan exceeds/
  );
});

test("refuses when the canonical head changes during verification", async () => {
  const base = provider();
  let headCalls = 0;

  const p = provider({
    async getBlock(number, full) {
      const block = await base.getBlock(number, full);

      if (number === 80) {
        headCalls++;

        if (headCalls === 3) {
          return {
            ...block,
            hash: "0x" + "dd".repeat(32)
          };
        }
      }

      return block;
    }
  });

  await assert.rejects(
    () => proveOrphanedTransaction(p, operation, options),
    /head changed/
  );
});

test("refuses a provider connected to another chain", async () => {
  await assert.rejects(
    () => proveOrphanedTransaction(
      provider({
        async getNetwork() {
          return { chainId: 1n };
        }
      }),
      operation,
      options
    ),
    /wrong chain/
  );
});