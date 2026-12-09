const { transitionTransaction } = require("./blockchain-transactions");

function parseQuantity(value, label) {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]+$/.test(value)) {
    throw new Error("Blockchain RPC returned an invalid " + label + ".");
  }
  return BigInt(value);
}

async function rpc(method, params) {
  const rawUrl = String(process.env.BLOCKCHAIN_RPC_URL || "").trim();
  if (!rawUrl) throw new Error("BLOCKCHAIN_RPC_URL is required for transaction reconciliation.");
  let url;
  try { url = new URL(rawUrl); } catch { throw new Error("The configured blockchain RPC URL is invalid."); }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("The blockchain RPC URL must use HTTP or HTTPS.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
      signal: controller.signal
    });
    if (!response.ok) throw new Error("Blockchain RPC request failed.");
    const body = await response.json();
    if (body.error || !Object.prototype.hasOwnProperty.call(body, "result")) {
      throw new Error("Blockchain RPC could not reconcile the transaction.");
    }
    return body.result;
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Blockchain RPC timed out during reconciliation.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function reconcileSubmittedTransactions(db, { minConfirmations, onConfirmed, onFailed } = {}) {
  const configuredChain = String(process.env.BLOCKCHAIN_CHAIN_ID || "").trim();
  if (!configuredChain) throw new Error("BLOCKCHAIN_CHAIN_ID must be configured before transaction reconciliation.");
  const expectedChainId = Number(configuredChain);
  if (!Number.isSafeInteger(expectedChainId) || expectedChainId <= 0) throw new Error("BLOCKCHAIN_CHAIN_ID is invalid.");
  const requiredConfirmations = minConfirmations == null
    ? Math.max(1, Math.min(1000, Number.parseInt(process.env.BLOCKCHAIN_CONFIRMATIONS || "1", 10) || 1))
    : Math.max(1, Math.min(1000, Number(minConfirmations)));
  if (!Number.isSafeInteger(requiredConfirmations)) throw new Error("Confirmation threshold is invalid.");

  const chainResult = await rpc("eth_chainId", []);
  const chainId = Number(parseQuantity(chainResult, "chain ID"));
  if (chainId !== expectedChainId) throw new Error(`RPC chain ID mismatch: expected ${expectedChainId}, received ${chainId}.`);
  const latestBlock = parseQuantity(await rpc("eth_blockNumber", []), "latest block number");
  const submitted = db.prepare("SELECT * FROM blockchain_transactions WHERE status = 'SUBMITTED' ORDER BY createdAt ASC LIMIT 100").all();

  const summary = { chainId, latestBlock: latestBlock.toString(), requiredConfirmations, checked: 0, pending: 0, awaitingConfirmations: 0, confirmed: 0, failed: 0, skipped: 0 };
  for (const transaction of submitted) {
    summary.checked += 1;
    if (transaction.chainId == null || Number(transaction.chainId) !== chainId) {
      summary.skipped += 1;
      continue;
    }
    const receipt = await rpc("eth_getTransactionReceipt", [transaction.transactionHash]);
    if (receipt == null) {
      summary.pending += 1;
      continue;
    }
    if (String(receipt.transactionHash || "").toLowerCase() !== String(transaction.transactionHash).toLowerCase()) {
      throw new Error("Blockchain RPC returned a receipt for a different transaction hash.");
    }
    const receiptBlock = parseQuantity(receipt.blockNumber, "receipt block number");
    const gasUsed = parseQuantity(receipt.gasUsed, "receipt gas used");
    const receiptStatus = Number(parseQuantity(receipt.status, "receipt status"));
    if (receiptStatus !== 0 && receiptStatus !== 1) throw new Error("Blockchain RPC returned an unsupported receipt status.");
    const confirmations = latestBlock >= receiptBlock ? latestBlock - receiptBlock + 1n : 0n;
    if (confirmations < BigInt(requiredConfirmations)) {
      summary.awaitingConfirmations += 1;
      continue;
    }
    if (receiptStatus === 0) {
      transitionTransaction(db, transaction.id, "FAILED", {
        errorMessage: "Transaction reverted on the configured blockchain network.",
        blockNumber: receiptBlock.toString(),
        gasUsed: gasUsed.toString(),
        receiptStatus
      });
      if (typeof onFailed === "function") await onFailed(db, transaction, receipt);
      summary.failed += 1;
      continue;
    }
    if (typeof onConfirmed === "function") {
      await onConfirmed(db, transaction, receipt);
    }
    transitionTransaction(db, transaction.id, "CONFIRMED", {
      blockNumber: receiptBlock.toString(),
      gasUsed: gasUsed.toString(),
      receiptStatus
    });
    summary.confirmed += 1;
  }
  return summary;
}

module.exports = { reconcileSubmittedTransactions };
