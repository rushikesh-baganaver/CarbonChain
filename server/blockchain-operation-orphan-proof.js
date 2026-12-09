"use strict";

function validHash(value) {
  return typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
}

/**
 * Produce a bounded canonical-chain absence proof for an old transaction.
 * The caller must choose a conservative finalityDepth appropriate to its
 * chain. This scans full canonical blocks, checks the provider's pending
 * transaction/receipt lookups, and rechecks the stable head after scanning.
 */
async function proveOrphanedTransaction(provider, operation, options = {}) {
  if (!provider || typeof provider.getNetwork !== "function" ||
      typeof provider.getBlockNumber !== "function" ||
      typeof provider.getBlock !== "function" ||
      typeof provider.getTransaction !== "function" ||
      typeof provider.getTransactionReceipt !== "function") {
    throw new Error("Orphan proof requires a full ethers-compatible provider.");
  }
  if (!operation || !validHash(operation.txHash)) throw new Error("Orphan proof requires a valid transaction hash.");
  const chainId = Number(options.chainId);
  const ancestorBlock = Number(options.ancestorBlock);
  const finalityDepth = Number(options.finalityDepth);
  const contractAddress = String(options.contractAddress || "");
  const maxScanBlocks = Number(options.maxScanBlocks || 5000);
  if (!Number.isSafeInteger(chainId) || chainId <= 0 ||
      !Number.isSafeInteger(ancestorBlock) || ancestorBlock < 0 ||
      !Number.isSafeInteger(finalityDepth) || finalityDepth < 1 ||
      !Number.isSafeInteger(maxScanBlocks) || maxScanBlocks < 1 ||
      !/^0x[0-9a-f]{40}$/i.test(contractAddress)) {
    throw new Error("Orphan proof requires valid chain, contract, ancestor, finality and scan bounds.");
  }
  const network = await provider.getNetwork();
  if (BigInt(network.chainId) !== BigInt(chainId)) throw new Error("Orphan proof provider is connected to the wrong chain.");

  const latestBefore = await provider.getBlockNumber();
  const stableHead = latestBefore - finalityDepth;
  if (stableHead <= Number(operation.blockNumber) || stableHead <= ancestorBlock) {
    throw new Error("Orphan proof refused: the replacement chain has not reached the required finality depth.");
  }
  const fromBlock = ancestorBlock + 1;
  if (stableHead - fromBlock + 1 > maxScanBlocks) {
    throw new Error("Orphan proof refused: canonical scan exceeds the configured safety bound.");
  }

  const initialHead = await provider.getBlock(latestBefore);
  if (!initialHead?.hash || !validHash(initialHead.hash)) throw new Error("Orphan proof could not establish the initial chain head.");

  const receipt = await provider.getTransactionReceipt(operation.txHash);
  if (receipt) return { classification: "CANONICAL_RECEIPT_PRESENT", safeToRecover: false };

  const pending = await provider.getTransaction(operation.txHash);
  if (pending) return { classification: "PENDING_OR_UNMINED", safeToRecover: false };

  for (let number = fromBlock; number <= stableHead; number++) {
    const block = await provider.getBlock(number, true);
    if (!block || Number(block.number) !== number || !validHash(block.hash) || !Array.isArray(block.transactions)) {
      throw new Error("Orphan proof refused: a full canonical block could not be verified.");
    }
    for (const transaction of block.transactions) {
      const hash = typeof transaction === "string" ? transaction : transaction?.hash;
      if (typeof hash === "string" && hash.toLowerCase() === operation.txHash.toLowerCase()) {
        return { classification: "CANONICAL_TRANSACTION_FOUND", safeToRecover: false };
      }
    }
  }

  const latestAfter = await provider.getBlockNumber();
  const finalHead = await provider.getBlock(latestBefore);
  if (latestAfter < latestBefore || !finalHead?.hash ||
      finalHead.hash.toLowerCase() !== initialHead.hash.toLowerCase()) {
    throw new Error("Orphan proof refused: canonical head changed during the scan.");
  }
  const finalReceipt = await provider.getTransactionReceipt(operation.txHash);
  const finalTransaction = await provider.getTransaction(operation.txHash);
  if (finalReceipt || finalTransaction) {
    return { classification: finalReceipt ? "CANONICAL_RECEIPT_PRESENT" : "PENDING_OR_UNMINED", safeToRecover: false };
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
