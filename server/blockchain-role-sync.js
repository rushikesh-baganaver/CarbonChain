const crypto = require("node:crypto");

const ROLE_BY_PERMISSION = Object.freeze({
  PROJECT_REGISTER: "PROJECT_REGISTRAR_ROLE",
  PROJECT_VERIFY: "VERIFIER_ROLE",
  CREDIT_ISSUE: "ISSUER_ROLE",
  PROJECT_DEACTIVATE: "VERIFIER_ROLE"
});
const SELECTORS = Object.freeze({ hasRole: "0x91d14854", grantRole: "0x2f2ff15d", revokeRole: "0xd547741f" });

function padAddress(address) {
  const value = String(address || "").toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(value)) throw new TypeError("A valid EVM wallet address is required.");
  return value.slice(2).padStart(64, "0");
}
function padBytes32(value) {
  const normalized = String(value || "").toLowerCase();
  if (!/^0x[a-f0-9]{64}$/.test(normalized)) throw new TypeError("A valid bytes32 role identifier is required.");
  return normalized.slice(2);
}
function encodeRoleCall(action, roleHash, walletAddress) {
  const selector = action === "GRANT" ? SELECTORS.grantRole : action === "REVOKE" ? SELECTORS.revokeRole : null;
  if (!selector) throw new TypeError("Role action must be GRANT or REVOKE.");
  return selector + padBytes32(roleHash) + padAddress(walletAddress);
}
async function rpcRequest(url, method, params = []) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("Configured blockchain RPC request failed.");
  const body = await response.json();
  if (body.error || !Object.prototype.hasOwnProperty.call(body, "result")) throw new Error("Configured blockchain RPC rejected a role-sync check.");
  return body.result;
}
async function prepareContractRoleChange(db, { actorId, targetUserId, permission, action }, request = rpcRequest) {
  if (process.env.BLOCKCHAIN_ENABLED !== "true") throw new Error("Set BLOCKCHAIN_ENABLED=true before preparing blockchain role transactions.");
  const normalizedPermission = String(permission || "").trim().toUpperCase();
  const roleName = ROLE_BY_PERMISSION[normalizedPermission];
  if (!roleName) throw new Error("This application permission has no delegable Solidity role. Credit transfer and retirement are holder actions; contract pause is reserved for the on-chain root.");
  const normalizedAction = String(action || "").trim().toUpperCase();
  if (!["GRANT", "REVOKE"].includes(normalizedAction)) throw new Error("Role action must be GRANT or REVOKE.");

  const root = db.prepare("SELECT rootUserId FROM master_admin_guard WHERE id = 1").get();
  if (!root || Number(root.rootUserId) !== Number(actorId)) throw new Error("Only the protected application Master Admin root can prepare contract role changes.");
  const rootWallet = db.prepare("SELECT walletAddress, chainId FROM master_admin_wallet_guard WHERE id = 1 AND rootUserId = ?").get(Number(actorId));
  if (!rootWallet) throw new Error("Link and verify the Master Admin root wallet before preparing contract role changes.");
  const target = db.prepare("SELECT u.id, u.role, w.walletAddress FROM users u JOIN wallet_accounts w ON w.userId = u.id WHERE u.id = ? AND u.email IS NOT NULL").get(Number(targetUserId));
  if (!target) throw new Error("Target account or its verified wallet was not found.");
  if (!["admin", "reviewer"].includes(target.role)) throw new Error("Contract operational roles can only be assigned to Admins or Reviewers.");
  const delegation = db.prepare("SELECT id, revokedAt FROM blockchain_role_delegations WHERE userId = ? AND permission = ?").get(Number(target.id), normalizedPermission);
  if (!delegation) throw new Error("Create the corresponding application permission delegation before synchronizing an on-chain role.");
  if (normalizedAction === "GRANT" && delegation.revokedAt) throw new Error("The application permission is revoked. Restore its delegation before granting the on-chain role.");
  if (normalizedAction === "REVOKE" && !delegation.revokedAt) throw new Error("Revoke the application permission first, then prepare the matching on-chain role revocation.");
  // The contract's VERIFIER_ROLE covers both verification and project deactivation.
  // Require both application delegations to agree so a narrow app permission cannot
  // accidentally grant the broader combined on-chain capability.
  if (roleName === "VERIFIER_ROLE") {
    const verifierPermissions = db.prepare("SELECT permission, revokedAt FROM blockchain_role_delegations WHERE userId = ? AND permission IN ('PROJECT_VERIFY','PROJECT_DEACTIVATE')").all(Number(target.id));
    const states = new Map(verifierPermissions.map(item => [item.permission, Boolean(item.revokedAt)]));
    const bothRevoked = states.get("PROJECT_VERIFY") === true && states.get("PROJECT_DEACTIVATE") === true;
    const bothActive = states.get("PROJECT_VERIFY") === false && states.get("PROJECT_DEACTIVATE") === false;
    if (normalizedAction === "GRANT" && !bothActive) throw new Error("The Solidity VERIFIER_ROLE covers both verification and deactivation. Grant both application permissions before granting this on-chain role.");
    if (normalizedAction === "REVOKE" && !bothRevoked) throw new Error("Revoke both PROJECT_VERIFY and PROJECT_DEACTIVATE application permissions before revoking the shared Solidity VERIFIER_ROLE.");
  }

  const rpcUrl = String(process.env.BLOCKCHAIN_RPC_URL || "").trim();
  const contractAddress = String(process.env.BLOCKCHAIN_CONTRACT_ADDRESS || "").trim();
  const configuredChainId = Number(process.env.BLOCKCHAIN_CHAIN_ID);
  if (!rpcUrl || !/^0x[a-fA-F0-9]{40}$/.test(contractAddress) || !Number.isSafeInteger(configuredChainId) || configuredChainId <= 0) {
    throw new Error("Set BLOCKCHAIN_RPC_URL, BLOCKCHAIN_CHAIN_ID and BLOCKCHAIN_CONTRACT_ADDRESS before synchronizing contract roles.");
  }
  if (Number(rootWallet.chainId) !== configuredChainId) throw new Error("The linked Master Admin wallet is registered on a different chain.");
  const chainHex = await request(rpcUrl, "eth_chainId");
  if (Number(BigInt(chainHex)) !== configuredChainId) throw new Error("Configured RPC chain does not match BLOCKCHAIN_CHAIN_ID.");
  const code = await request(rpcUrl, "eth_getCode", [contractAddress, "latest"]);
  if (typeof code !== "string" || !/^0x[0-9a-f]+$/i.test(code) || code === "0x") throw new Error("No deployed contract bytecode was found at BLOCKCHAIN_CONTRACT_ADDRESS.");

  const roleHex = await request(rpcUrl, "web3_sha3", ["0x" + Buffer.from(roleName, "utf8").toString("hex")]);
  padBytes32(roleHex);
  const adminRole = "0x" + "0".repeat(64);
  const rootCall = SELECTORS.hasRole + padBytes32(adminRole) + padAddress(rootWallet.walletAddress);
  const rootHasAdmin = await request(rpcUrl, "eth_call", [{ to: contractAddress, data: rootCall }, "latest"]);
  if (BigInt(rootHasAdmin) !== 1n) throw new Error("The linked Master Admin wallet does not hold the contract's DEFAULT_ADMIN_ROLE.");

  const targetCall = SELECTORS.hasRole + padBytes32(roleHex) + padAddress(target.walletAddress);
  const targetHasRole = await request(rpcUrl, "eth_call", [{ to: contractAddress, data: targetCall }, "latest"]);
  const alreadyHasRole = BigInt(targetHasRole) === 1n;
  if (normalizedAction === "GRANT" && alreadyHasRole) throw new Error("The target wallet already holds this on-chain role.");
  if (normalizedAction === "REVOKE" && !alreadyHasRole) throw new Error("The target wallet does not currently hold this on-chain role.");

  const data = encodeRoleCall(normalizedAction, roleHex, target.walletAddress);
  return {
    action: normalizedAction,
    permission: normalizedPermission,
    solidityRole: roleName,
    targetUserId: Number(target.id),
    targetWallet: target.walletAddress,
    rootWallet: rootWallet.walletAddress,
    chainId: configuredChainId,
    contractAddress,
    data,
    payloadHash: "0x" + crypto.createHash("sha256").update(JSON.stringify({ action: normalizedAction, roleHex, target: target.walletAddress.toLowerCase(), contractAddress: contractAddress.toLowerCase(), chainId: configuredChainId })).digest("hex"),
    warning: "Review this call in MetaMask. It changes a contract role and requires an explicit transaction signed by the linked Master Admin wallet."
  };
}


async function verifySubmittedRoleTransaction(db, { actorId, transactionHash }, request = rpcRequest) {
  if (process.env.BLOCKCHAIN_ENABLED !== "true") throw new Error("Set BLOCKCHAIN_ENABLED=true before recording blockchain role transactions.");
  const hash = String(transactionHash || "").trim();
  if (!/^0x[a-fA-F0-9]{64}$/.test(hash)) throw new Error("A valid transaction hash is required.");
  const root = db.prepare("SELECT rootUserId FROM master_admin_guard WHERE id = 1").get();
  if (!root || Number(root.rootUserId) !== Number(actorId)) throw new Error("Only the protected Master Admin root can record contract role transactions.");
  const rpcUrl = String(process.env.BLOCKCHAIN_RPC_URL || "").trim();
  const contractAddress = String(process.env.BLOCKCHAIN_CONTRACT_ADDRESS || "").trim();
  const chainId = Number(process.env.BLOCKCHAIN_CHAIN_ID);
  if (!rpcUrl || !/^0x[a-fA-F0-9]{40}$/.test(contractAddress) || !Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new Error("Blockchain RPC, chain ID and contract address must be configured.");
  }
  const actualChain = Number(BigInt(await request(rpcUrl, "eth_chainId")));
  if (actualChain !== chainId) throw new Error("Configured RPC chain ID does not match.");
  const tx = await request(rpcUrl, "eth_getTransactionByHash", [hash]);
  if (!tx) throw new Error("The configured RPC cannot find this transaction yet. Wait briefly and retry.");
  if (String(tx.hash).toLowerCase() !== hash.toLowerCase() ||
      String(tx.to || "").toLowerCase() !== contractAddress.toLowerCase() ||
      String(tx.chainId ? Number(BigInt(tx.chainId)) : chainId) !== String(chainId)) {
    throw new Error("The transaction hash does not identify a call to the configured CarbonCreditToken contract on the expected chain.");
  }
  const from = String(tx.from || "").toLowerCase();
  const rootWallet = db.prepare("SELECT walletAddress FROM master_admin_wallet_guard WHERE id = 1 AND rootUserId = ?").get(Number(actorId));
  if (!rootWallet || from !== rootWallet.walletAddress.toLowerCase()) throw new Error("The submitted transaction was not sent by the linked Master Admin root wallet.");
  const input = String(tx.input || tx.data || "").toLowerCase();
  const selector = input.slice(0, 10);
  const action = selector === SELECTORS.grantRole ? "GRANT" : selector === SELECTORS.revokeRole ? "REVOKE" : null;
  if (!action || input.length !== 138) throw new Error("The transaction calldata is not a supported grantRole or revokeRole call.");
  const roleHex = "0x" + input.slice(10, 74);
  const targetAddress = "0x" + input.slice(98, 138);
  const knownRoleNames = Object.entries(ROLE_BY_PERMISSION);
  const rolePermission = [];
  for (const [permission, roleName] of knownRoleNames) {
    const expected = await request(rpcUrl, "web3_sha3", ["0x" + Buffer.from(roleName, "utf8").toString("hex")]);
    if (String(expected).toLowerCase() === roleHex) rolePermission.push(permission);
  }
  if (!rolePermission.length) throw new Error("The transaction references a role that is not mapped to CarbonChain application permissions.");
  const target = db.prepare("SELECT u.id, u.username FROM users u JOIN wallet_accounts w ON w.userId = u.id WHERE lower(w.walletAddress) = ?").get(targetAddress);
  if (!target) throw new Error("The transaction target wallet is not linked to a CarbonChain account.");
  const permission = rolePermission[0];
  const payloadHash = "0x" + crypto.createHash("sha256").update(JSON.stringify({ action, roleHex, target: targetAddress, contractAddress: contractAddress.toLowerCase(), chainId })).digest("hex");
  return {
    transactionHash: hash,
    operation: action === "GRANT" ? "CONTRACT_ROLE_GRANT" : "CONTRACT_ROLE_REVOKE",
    permission,
    projectId: null,
    chainId,
    fromAddress: from,
    toAddress: contractAddress,
    payloadHash,
    idempotencyKey: "contract-role-" + hash.toLowerCase(),
    createdBy: Number(actorId)
  };
}

module.exports = { ROLE_BY_PERMISSION, encodeRoleCall, prepareContractRoleChange, verifySubmittedRoleTransaction };
