const DEFAULT_TIMEOUT_MS = 5000;

function isAddress(value) {
  return typeof value === "string" && /^0x[a-fA-F0-9]{40}$/.test(value);
}

async function rpcRequest(url, method, params = []) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`RPC returned HTTP ${response.status}`);
    const payload = await response.json();
    if (payload.error) throw new Error(payload.error.message || "JSON-RPC request failed");
    if (!Object.prototype.hasOwnProperty.call(payload, "result")) {
      throw new Error("RPC response did not contain a result");
    }
    return payload.result;
  } finally {
    clearTimeout(timeout);
  }
}

async function getBlockchainStatus() {
  const enabled = process.env.BLOCKCHAIN_ENABLED === "true";
  const rpcUrl = String(process.env.BLOCKCHAIN_RPC_URL || "").trim();
  const contractAddress = String(process.env.BLOCKCHAIN_CONTRACT_ADDRESS || "").trim();
  const expectedChainId = String(process.env.BLOCKCHAIN_CHAIN_ID || "").trim();

  const status = {
    enabled,
    connected: false,
    contractConfigured: isAddress(contractAddress),
    contractDeployed: false,
    writesEnabled: false,
    network: null,
    chainId: null,
    blockNumber: null,
    message: "Blockchain integration is in read-only connection-check mode. SQLite remains the application source of truth."
  };

  if (!enabled) {
    status.message = "Blockchain integration is disabled. Existing SQLite workflows are unchanged.";
    return status;
  }
  if (!rpcUrl) {
    status.message = "Blockchain is enabled but BLOCKCHAIN_RPC_URL is not configured.";
    return status;
  }
  let parsedRpcUrl;
  try {
    parsedRpcUrl = new URL(rpcUrl);
  } catch {
    status.message = "BLOCKCHAIN_RPC_URL must be a valid HTTP or HTTPS URL.";
    return status;
  }
  if (!["http:", "https:"].includes(parsedRpcUrl.protocol)) {
    status.message = "BLOCKCHAIN_RPC_URL must use HTTP or HTTPS.";
    return status;
  }
  if (contractAddress && !status.contractConfigured) {
    status.message = "BLOCKCHAIN_CONTRACT_ADDRESS is not a valid EVM address.";
    return status;
  }

  const [chainIdHex, blockNumberHex] = await Promise.all([
    rpcRequest(rpcUrl, "eth_chainId"),
    rpcRequest(rpcUrl, "eth_blockNumber")
  ]);
  if (!/^0x[0-9a-f]+$/i.test(String(chainIdHex)) || !/^0x[0-9a-f]+$/i.test(String(blockNumberHex))) {
    status.message = "RPC returned an invalid chain ID or block number.";
    return status;
  }
  const chainId = Number.parseInt(chainIdHex, 16);
  const blockNumber = Number.parseInt(blockNumberHex, 16);
  if (!Number.isSafeInteger(chainId) || !Number.isSafeInteger(blockNumber)) {
    status.message = "RPC returned a chain ID or block number outside the supported numeric range.";
    return status;
  }
  status.connected = true;
  status.chainId = chainId;
  status.blockNumber = blockNumber;
  status.network = chainId === 31337 ? "hardhat-local" :
    chainId === 11155111 ? "sepolia" : "evm-network";
  if (expectedChainId && Number(expectedChainId) !== chainId) {
    status.connected = false;
    status.message = `Connected to chain ID ${chainId}, but BLOCKCHAIN_CHAIN_ID expects ${expectedChainId}.`;
    return status;
  }

  if (status.contractConfigured) {
    const bytecode = await rpcRequest(rpcUrl, "eth_getCode", [contractAddress, "latest"]);
    status.contractDeployed = typeof bytecode === "string" && bytecode !== "0x" && bytecode !== "0x0";
    if (!status.contractDeployed) {
      status.message = "RPC is connected, but no contract bytecode was found at BLOCKCHAIN_CONTRACT_ADDRESS.";
      return status;
    }
  }
  status.writesEnabled = enabled && status.connected && status.contractDeployed;
  status.message = status.contractConfigured
    ? status.writesEnabled
      ? "Blockchain RPC and contract are reachable. MetaMask transaction preparation is enabled; users must review and sign each transaction."
      : "Blockchain RPC and contract are reachable, but blockchain transaction writes are disabled. Set BLOCKCHAIN_ENABLED=true only when ready."
    : "Blockchain RPC is reachable. Configure BLOCKCHAIN_CONTRACT_ADDRESS to check the deployed contract.";
  return status;
}

module.exports = { getBlockchainStatus };
