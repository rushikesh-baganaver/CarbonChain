const {
  Contract,
  Interface,
  JsonRpcProvider,
  getAddress,
  isAddress,
  keccak256,
  toUtf8Bytes,
  verifyMessage
} = require("ethers");

const ABI = [
  "function masterAdmin() view returns (address)",
  "function hasRole(bytes32 role,address account) view returns (bool)",
  "function balanceOf(address account,uint256 id) view returns (uint256)",
  "function totalSupply(uint256 id) view returns (uint256)",
  "function knownProjectToken(uint256 id) view returns (bool)",
  "function registeredProjectToken(uint256 id) view returns (bool)",
  "function projectRefByTokenId(uint256 id) view returns (bytes32)",
  "function registerProject(bytes32 projectRef,string metadataURI) returns (uint256)",
  "function recordProjectVerification(bytes32 projectRef,bytes32 verificationHash)",
  "function setProjectStatus(bytes32 projectRef,bool active)",
  "function getProject(bytes32 projectRef) view returns (uint256 tokenId,bool registered,bool verified,bool active,bytes32 verificationHash,string metadataURI)",
  "function projectMetadataURI(uint256 tokenId) view returns (string)",
  "event ProjectRegistered(bytes32 indexed projectRef,uint256 indexed tokenId,string metadataURI,address indexed registrar)",
  "event ProjectVerificationRecorded(bytes32 indexed projectRef,uint256 indexed tokenId,bytes32 verificationHash,address indexed verifier)",
  "event ProjectStatusChanged(bytes32 indexed projectRef,bool active,address indexed changedBy)",
  "function setOperationalRole(address account,bytes32 role,bool enabled)",
  "function issueCredits(address recipient,uint256 tokenId,uint256 amount)",
  "function issuanceCap(uint256 tokenId) view returns (uint256)",
  "function setProjectIssuanceCap(uint256 tokenId,uint256 cap)",
  "function registerProject(bytes32 projectRef,string metadataURI) returns (uint256)",
  "function recordProjectVerification(bytes32 projectRef,bytes32 verificationHash)",
  "function setProjectStatus(bytes32 projectRef,bool active)",
  "function getProject(bytes32 projectRef) view returns (uint256 tokenId,bool registered,bool verified,bool active,bytes32 verificationHash,string metadataURI)",
  "function projectRefByTokenId(uint256 tokenId) view returns (bytes32)",
  "event ProjectRegistered(bytes32 indexed projectRef,uint256 indexed tokenId,string metadataURI,address indexed registrar)",
  "event ProjectVerificationRecorded(bytes32 indexed projectRef,uint256 indexed tokenId,bytes32 verificationHash,address indexed verifier)",
  "event ProjectStatusChanged(bytes32 indexed projectRef,bool active,address indexed changedBy)",
  "function retireCredits(uint256 tokenId,uint256 amount,bytes32 retirementRef)",
  "function safeTransferFrom(address from,address to,uint256 id,uint256 amount,bytes data)",
  "function transferCreditsFrom(address holder,address recipient,uint256 tokenId,uint256 amount)",
  "function retireCreditsFrom(address holder,uint256 tokenId,uint256 amount,bytes32 retirementRef)",
  "function setApprovalForAll(address operator,bool approved)",
  "function isApprovedForAll(address account,address operator) view returns (bool)",
  "function pausePlatform()",
  "function unpausePlatform()",
  "function paused() view returns (bool)",
  "event OperationalRoleUpdated(address indexed account,bytes32 indexed role,bool enabled,address indexed changedBy)",
  "event ProjectIssuanceCapSet(uint256 indexed tokenId,uint256 cap,address indexed changedBy)",
  "event CreditsIssued(address indexed recipient,uint256 indexed tokenId,uint256 amount,address indexed issuedBy)",
  "event CreditsRetired(address indexed holder,uint256 indexed tokenId,uint256 amount,bytes32 indexed retirementRef,address retiredBy)",
  "event TransferSingle(address indexed operator,address indexed from,address indexed to,uint256 id,uint256 value)",
  "event TransferBatch(address indexed operator,address indexed from,address indexed to,uint256[] ids,uint256[] values)",
  "event ApprovalForAll(address indexed account,address indexed operator,bool approved)",
  "event PlatformPauseChanged(bool paused,address indexed changedBy)"
];

const ROLE_NAMES = ["ADMIN_ROLE", "REVIEWER_ROLE", "ISSUER_ROLE", "PROJECT_REGISTRAR_ROLE", "VERIFIER_ROLE", "MARKET_OPERATOR_ROLE", "RETIREMENT_OPERATOR_ROLE"];
const ROLE_HASHES = Object.fromEntries(ROLE_NAMES.map((name) => [name, keccak256(toUtf8Bytes(name))]));
const iface = new Interface(ABI);
let providerCache;
let contractCache;

function config() {
  const enabled = String(process.env.BLOCKCHAIN_ENABLED || "false").toLowerCase() === "true";
  const rpcUrl = String(process.env.BLOCKCHAIN_RPC_URL || process.env.RPC_URL || "").trim();
  const contractAddress = String(process.env.BLOCKCHAIN_CONTRACT_ADDRESS || "").trim();
  const chainId = Number(process.env.BLOCKCHAIN_CHAIN_ID || process.env.CHAIN_ID || 0);
  const requestedConfirmations = Number(process.env.BLOCKCHAIN_CONFIRMATIONS || 1);
  const confirmations = Number.isSafeInteger(requestedConfirmations) && requestedConfirmations > 0 ? requestedConfirmations : 1;
  const configured = Boolean(rpcUrl && contractAddress && Number.isSafeInteger(chainId) && chainId > 0 && isAddress(contractAddress));
  return { enabled, configured, rpcUrl, contractAddress, chainId, confirmations };
}

function getProvider() {
  const cfg = config();
  if (!cfg.enabled) throw new Error("Blockchain integration is disabled.");
  if (!cfg.configured) throw new Error("Blockchain configuration is incomplete. Set BLOCKCHAIN_RPC_URL, BLOCKCHAIN_CHAIN_ID and BLOCKCHAIN_CONTRACT_ADDRESS.");
  if (!providerCache) providerCache = new JsonRpcProvider(cfg.rpcUrl, cfg.chainId, { staticNetwork: true });
  return providerCache;
}

function getContract() {
  if (!contractCache) contractCache = new Contract(config().contractAddress, ABI, getProvider());
  return contractCache;
}

async function assertReady() {
  const cfg = config();
  if (!cfg.enabled) throw new Error("Blockchain integration is disabled.");
  if (!cfg.configured) throw new Error("Blockchain configuration is incomplete.");
  const provider = getProvider();
  const network = await provider.getNetwork();
  if (Number(network.chainId) !== cfg.chainId) throw new Error("RPC chain ID does not match BLOCKCHAIN_CHAIN_ID.");
  const code = await provider.getCode(cfg.contractAddress);
  if (!code || code === "0x") throw new Error("No contract is deployed at BLOCKCHAIN_CONTRACT_ADDRESS on the configured chain.");
  const contract = getContract();
  const root = await contract.masterAdmin();
  return { cfg, provider, contract, masterAdmin: getAddress(root), chainId: Number(network.chainId), paused: await contract.paused() };
}

async function getStatus() {
  const cfg = config();
  if (!cfg.enabled) return { enabled: false, configured: cfg.configured, connected: false, message: "Blockchain is safely disabled. The application continues in prototype mode." };
  if (!cfg.configured) return { enabled: true, configured: false, connected: false, message: "Blockchain is enabled in configuration but required RPC, chain ID or contract address is missing." };
  try {
    const ready = await assertReady();
    return {
      enabled: true, configured: true, connected: true, chainId: ready.chainId,
      contractAddress: cfg.contractAddress, masterAdmin: ready.masterAdmin,
      paused: ready.paused, confirmationsRequired: cfg.confirmations,
      message: "Connected to the configured CarbonChain contract."
    };
  } catch (error) {
    return { enabled: true, configured: true, connected: false, message: error.message };
  }
}

function normalizeAddress(address) {
  if (!isAddress(String(address || ""))) throw new Error("A valid EVM wallet address is required.");
  return getAddress(address);
}

function verifyWalletMessage(message, signature) {
  return getAddress(verifyMessage(message, signature));
}

async function hasRole(roleName, address) {
  if (!ROLE_HASHES[roleName]) throw new Error("Unsupported operational role.");
  const ready = await assertReady();
  return ready.contract.hasRole(ROLE_HASHES[roleName], normalizeAddress(address));
}

function encodeRoleUpdate(address, roleName, enabled) {
  if (!ROLE_HASHES[roleName]) throw new Error("Unsupported operational role.");
  return iface.encodeFunctionData("setOperationalRole", [normalizeAddress(address), ROLE_HASHES[roleName], Boolean(enabled)]);
}

function projectReference(projectId) {
  const id = Number(projectId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("A valid CarbonChain project ID is required.");
  return keccak256(toUtf8Bytes("CarbonChainProject:" + id));
}

function encodeProjectRegistration(projectRef, metadataURI) {
  return iface.encodeFunctionData("registerProject", [projectRef, String(metadataURI)]);
}

function encodeProjectVerification(projectRef, verificationHash) {
  return iface.encodeFunctionData("recordProjectVerification", [projectRef, verificationHash]);
}

function hashProjectSnapshot(snapshot) {
  return keccak256(toUtf8Bytes(JSON.stringify(snapshot)));
}

function encodeIssuanceCap(tokenId, cap) {
  return iface.encodeFunctionData("setProjectIssuanceCap", [BigInt(tokenId), BigInt(cap)]);
}

function encodeIssuance(recipient, tokenId, amount) {
  return iface.encodeFunctionData("issueCredits", [normalizeAddress(recipient), BigInt(tokenId), BigInt(amount)]);
}

function encodeRetirement(tokenId, amount, reference) {
  return iface.encodeFunctionData("retireCredits", [BigInt(tokenId), BigInt(amount), reference]);
}

function encodeDelegatedTransfer(holder, recipient, tokenId, amount) {
  return iface.encodeFunctionData("transferCreditsFrom", [normalizeAddress(holder), normalizeAddress(recipient), BigInt(tokenId), BigInt(amount)]);
}

function encodeDelegatedRetirement(holder, tokenId, amount, reference) {
  return iface.encodeFunctionData("retireCreditsFrom", [normalizeAddress(holder), BigInt(tokenId), BigInt(amount), reference]);
}

function encodeApproval(operator, approved) {
  return iface.encodeFunctionData("setApprovalForAll", [normalizeAddress(operator), Boolean(approved)]);
}

function encodeTransfer(from, to, tokenId, amount) {
  return iface.encodeFunctionData("safeTransferFrom", [normalizeAddress(from), normalizeAddress(to), BigInt(tokenId), BigInt(amount), "0x"]);
}

async function verifyTransactionReceipt(txHash) {
  const ready = await assertReady();
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(txHash || ""))) throw new Error("A valid transaction hash is required.");
  const receipt = await ready.provider.getTransactionReceipt(txHash);
  if (!receipt) throw new Error("Transaction receipt was not found on the configured chain.");
  const receiptStatus = Number(receipt.status);
  if (receiptStatus !== 0 && receiptStatus !== 1) throw new Error("Blockchain RPC returned an unsupported receipt status.");
  const currentBlock = await ready.provider.getBlockNumber();
  const confirmations = currentBlock - Number(receipt.blockNumber) + 1;
  if (confirmations < ready.cfg.confirmations) throw new Error("Transaction is not confirmed yet. Required confirmations: " + ready.cfg.confirmations + ".");
  const events = [];
  for (const log of receipt.logs || []) {
    if (String(log.address).toLowerCase() !== ready.cfg.contractAddress.toLowerCase()) continue;
    try {
      const parsed = iface.parseLog(log);
      if (parsed) events.push({ name: parsed.name, args: parsed.args, logIndex: log.index });
    } catch (_) {
      // Ignore unrelated contract logs.
    }
  }
  return { receipt, events, confirmations, success: receiptStatus === 1, chainId: ready.chainId, contractAddress: getAddress(ready.cfg.contractAddress) };
}

module.exports = {
  ABI, ROLE_NAMES, ROLE_HASHES, iface, config, getStatus, assertReady, getContract,
  normalizeAddress, verifyWalletMessage, hasRole, encodeRoleUpdate, projectReference, encodeProjectRegistration, encodeProjectVerification, hashProjectSnapshot, encodeIssuance, encodeIssuanceCap,
  encodeRetirement, encodeTransfer, encodeDelegatedTransfer, encodeDelegatedRetirement, encodeApproval, verifyTransactionReceipt
};
