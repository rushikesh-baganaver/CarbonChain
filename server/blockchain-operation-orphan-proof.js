"use strict";

function validHash(value) {
  return typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
}

function sameHash(a, b) {
  return typeof a === "string" &&
    typeof b === "string" &&
    a.toLowerCase() === b.toLowerCase();
}

function verifyBlockHeader(block, expectedNumber) {
  if (
    !block ||
    Number(block.number) !== expectedNumber ||
    !validHash(block.hash) ||
    !validHash(block.parentHash)
  ) {
    throw new Error(
      `Orphan proof refused: block ${expectedNumber} has invalid or incomplete header data.`
    );
  }
}

/**
 * Produce a bounded canonical-chain absence proof for an old transaction.
 *
 * Verifies:
 * - Provider network and chain ID.
 * - Ancestor block header.
 * - Parent-hash continuity across the entire scanned range.
 * - Full transaction contents through the stable finalized head.
 * - Finality tail connecting stableHead to latestBefore.
 * - Canonical head stability before and after scanning.
 *
 * The ancestor hash is obtained from the configured provider. This establishes
 * provider-reported continuity, not independent trust in the ancestor itself.
 */
async function proveOrphanedTransaction(provider, operation, options = {}) {
  if (
    !provider ||
    typeof provider.getNetwork !== "function" ||
    typeof provider.getBlockNumber !== "function" ||
    typeof provider.getBlock !== "function" ||
    typeof provider.getTransaction !== "function" ||
    typeof provider.getTransactionReceipt !== "function"
  ) {
    throw new Error(
      "Orphan proof requires a full ethers-compatible provider."
    );
  }

  if (!operation || !validHash(operation.txHash)) {
    throw new Error("Orphan proof requires a valid transaction hash.");
  }

  const chainId = Number(options.chainId);
  const ancestorBlock = Number(options.ancestorBlock);
  const finalityDepth = Number(options.finalityDepth);
  const contractAddress = String(options.contractAddress || "");
  const maxScanBlocks = Number(options.maxScanBlocks || 5000);
  const operationBlock = Number(operation.blockNumber);

  if (
    !Number.isSafeInteger(chainId) ||
    chainId <= 0 ||
    !Number.isSafeInteger(ancestorBlock) ||
    ancestorBlock < 0 ||
    !Number.isSafeInteger(finalityDepth) ||
    finalityDepth < 1 ||
    !Number.isSafeInteger(maxScanBlocks) ||
    maxScanBlocks < 1 ||
    !Number.isSafeInteger(operationBlock) ||
    operationBlock < 0 ||
    !/^0x[0-9a-f]{40}$/i.test(contractAddress)
  ) {
    throw new Error(
      "Orphan proof requires valid chain, contract, operation block, ancestor, finality and scan bounds."
    );
  }

  const network = await provider.getNetwork();

  if (BigInt(network.chainId) !== BigInt(chainId)) {
    throw new Error(
      "Orphan proof provider is connected to the wrong chain."
    );
  }

  const latestBefore = await provider.getBlockNumber();

  if (!Number.isSafeInteger(latestBefore) || latestBefore < 0) {
    throw new Error("Orphan proof received an invalid latest block number.");
  }

  const stableHead = latestBefore - finalityDepth;

  if (stableHead <= operationBlock || stableHead <= ancestorBlock) {
    throw new Error(
      "Orphan proof refused: the replacement chain has not reached the required finality depth."
    );
  }

  const fromBlock = ancestorBlock + 1;

  if (stableHead - fromBlock + 1 > maxScanBlocks) {
    throw new Error(
      "Orphan proof refused: canonical scan exceeds the configured safety bound."
    );
  }

  const ancestor = await provider.getBlock(ancestorBlock);

  verifyBlockHeader(ancestor, ancestorBlock);

  const initialHead = await provider.getBlock(latestBefore);

  verifyBlockHeader(initialHead, latestBefore);

  // The initial head must be reachable from the selected ancestor.
  let previousHash = ancestor.hash;

  const receipt = await provider.getTransactionReceipt(operation.txHash);

  if (receipt) {
    return {
      classification: "CANONICAL_RECEIPT_PRESENT",
      safeToRecover: false
    };
  }

  const pending = await provider.getTransaction(operation.txHash);

  if (pending) {
    return {
      classification: "PENDING_OR_UNMINED",
      safeToRecover: false
    };
  }

  // Verify the replacement chain and inspect full transaction contents
  // through the stable finalized head.
  for (let number = fromBlock; number <= stableHead; number++) {
    const block = await provider.getBlock(number, true);

    verifyBlockHeader(block, number);

    if (!sameHash(block.parentHash, previousHash)) {
      throw new Error(
        `Orphan proof refused: parent-hash continuity failure at block ${number}.`
      );
    }

    if (!Array.isArray(block.transactions)) {
      throw new Error(
        `Orphan proof refused: full transaction data is missing at block ${number}.`
      );
    }

    for (const transaction of block.transactions) {
      const hash =
        typeof transaction === "string"
          ? transaction
          : transaction?.hash;

      if (
        typeof hash === "string" &&
        hash.toLowerCase() === operation.txHash.toLowerCase()
      ) {
        return {
          classification: "CANONICAL_TRANSACTION_FOUND",
          safeToRecover: false
        };
      }
    }

    previousHash = block.hash;
  }

  // Verify the finality tail. These blocks connect stableHead to
  // the initially established latest head.
  for (let number = stableHead + 1; number <= latestBefore; number++) {
    const block = await provider.getBlock(number);

    verifyBlockHeader(block, number);

    if (!sameHash(block.parentHash, previousHash)) {
      throw new Error(
        `Orphan proof refused: parent-hash continuity failure at block ${number}.`
      );
    }

    previousHash = block.hash;
  }

  if (!sameHash(previousHash, initialHead.hash)) {
    throw new Error(
      "Orphan proof refused: scanned chain does not connect to the established canonical head."
    );
  }

  const latestAfter = await provider.getBlockNumber();
  const finalHead = await provider.getBlock(latestBefore);

  if (
    latestAfter < latestBefore ||
    !finalHead ||
    !validHash(finalHead.hash) ||
    !sameHash(finalHead.hash, initialHead.hash)
  ) {
    throw new Error(
      "Orphan proof refused: canonical head changed during the scan."
    );
  }

  const finalReceipt = await provider.getTransactionReceipt(operation.txHash);
  const finalTransaction = await provider.getTransaction(operation.txHash);

  if (finalReceipt || finalTransaction) {
    return {
      classification: finalReceipt
        ? "CANONICAL_RECEIPT_PRESENT"
        : "PENDING_OR_UNMINED",
      safeToRecover: false
    };
  }

  return {
    classification: "ORPHANED_PROVEN",
    safeToRecover: true,
    txHash: operation.txHash,
    chainId,
    contractAddress,
    ancestorBlock,
    stableHead,
    finalityDepth,
    scannedFromBlock: fromBlock,
    scannedThroughBlock: stableHead,
    canonicalHeadNumber: latestBefore,
    canonicalHeadHash: initialHead.hash
  };
}

module.exports = { proveOrphanedTransaction };
