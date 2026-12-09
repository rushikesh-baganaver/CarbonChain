"use strict";

/**
 * Classify the current canonical-chain position of an operation receipt.
 *
 * This is deliberately a verifier, not a recovery executor. A missing receipt
 * is never treated as proof that a transaction was orphaned: it may be pending,
 * dropped, temporarily unavailable, or re-included later.
 */
function validHash(value) {
  return typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
}

function safeNumber(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error("Receipt verification requires a valid " + label + ".");
  }
  return number;
}

async function classifyOperationReceipt(provider, operation, options = {}) {
  if (!provider || typeof provider.getTransactionReceipt !== "function" ||
      typeof provider.getTransaction !== "function" || typeof provider.getBlock !== "function") {
    throw new Error("Receipt verification requires an ethers-compatible provider.");
  }
  if (!operation || !validHash(operation.txHash)) {
    throw new Error("Receipt verification requires a valid transaction hash.");
  }

  const expectedChainId = safeNumber(options.chainId, "expected chain ID");
  if (expectedChainId <= 0) throw new Error("Receipt verification requires a valid expected chain ID.");
  const ancestorBlock = safeNumber(options.ancestorBlock, "common ancestor block");
  const network = await provider.getNetwork();
  if (BigInt(network.chainId) !== BigInt(expectedChainId)) {
    return { classification: "WRONG_CHAIN", safeToRecover: false, writesPerformed: false };
  }

  const receipt = await provider.getTransactionReceipt(operation.txHash);
  if (!receipt) {
    const transaction = await provider.getTransaction(operation.txHash);
    return {
      classification: transaction ? "PENDING_OR_UNMINED" : "NOT_FOUND_UNPROVEN",
      safeToRecover: false,
      writesPerformed: false,
      transactionKnown: Boolean(transaction)
    };
  }

  if (!validHash(receipt.hash || receipt.transactionHash) || 
      String(receipt.hash || receipt.transactionHash).toLowerCase() !== operation.txHash.toLowerCase()) {
    return { classification: "RECEIPT_IDENTITY_MISMATCH", safeToRecover: false, writesPerformed: false };
  }
  if (!validHash(receipt.blockHash) || receipt.blockNumber === null || receipt.blockNumber === undefined) {
    return { classification: "INCOMPLETE_RECEIPT", safeToRecover: false, writesPerformed: false };
  }

  const blockNumber = safeNumber(receipt.blockNumber, "receipt block number");
  const block = await provider.getBlock(blockNumber);
  if (!block || !validHash(block.hash)) {
    return { classification: "CANONICAL_BLOCK_UNAVAILABLE", safeToRecover: false, writesPerformed: false };
  }
  if (block.hash.toLowerCase() !== receipt.blockHash.toLowerCase()) {
    return { classification: "RECEIPT_BLOCK_NOT_CANONICAL", safeToRecover: false, writesPerformed: false };
  }

  const observed = {
    txHash: operation.txHash,
    blockNumber,
    blockHash: receipt.blockHash,
    transactionIndex: Number.isSafeInteger(Number(receipt.index ?? receipt.transactionIndex))
      ? Number(receipt.index ?? receipt.transactionIndex) : null,
    status: receipt.status === null || receipt.status === undefined ? null : Number(receipt.status)
  };

  if (blockNumber <= ancestorBlock) {
    return { classification: "CANONICAL_AT_OR_BEFORE_ANCESTOR", safeToRecover: false, writesPerformed: false, observed };
  }

  const expectedBlock = operation.blockNumber === null || operation.blockNumber === undefined
    ? null : Number(operation.blockNumber);
  const expectedBlockHash = operation.blockHash || operation.receiptBlockHash || null;
  const expectedIndex = operation.transactionIndex === null || operation.transactionIndex === undefined
    ? null : Number(operation.transactionIndex);
  const reIncluded = (expectedBlock !== null && expectedBlock !== blockNumber) ||
    (expectedBlockHash && expectedBlockHash.toLowerCase() !== receipt.blockHash.toLowerCase()) ||
    (expectedIndex !== null && observed.transactionIndex !== null && expectedIndex !== observed.transactionIndex);

  if (Number(receipt.status) === 0) {
    return {
      classification: reIncluded ? "REINCLUDED_CANONICALLY_REVERTED" : "CANONICALLY_REVERTED",
      safeToRecover: false,
      writesPerformed: false,
      observed
    };
  }

  return {
    classification: reIncluded ? "REINCLUDED_CANONICALLY" : "CANONICAL_RECEIPT_PRESENT",
    safeToRecover: false,
    writesPerformed: false,
    observed
  };
}

module.exports = { classifyOperationReceipt };
