const crypto = require("node:crypto");

function pad32(value) {
  const v = String(value || "").replace(/^0x/i, "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(v)) throw new TypeError("Invalid bytes32 value.");
  return v.padStart(64, "0");
}
function encodeRegisterProject(selector, projectRef, metadataURI) {
  const signature = String(selector || "").toLowerCase();
  if (!/^0x[a-f0-9]{8}$/.test(signature)) throw new TypeError("Invalid registerProject selector.");
  const bytes = Buffer.from(String(metadataURI), "utf8");
  const paddedLength = Math.ceil(bytes.length / 32) * 32;
  const tail = bytes.length.toString(16).padStart(64, "0") + bytes.toString("hex").padEnd(paddedLength * 2, "0");
  return signature + pad32(projectRef) + (64).toString(16).padStart(64, "0") + tail;
}
async function rpcRequest(url, method, params = []) {
  const response = await fetch(url, { method:"POST", headers:{"content-type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}), signal:AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Configured blockchain RPC request failed.");
  const body = await response.json();
  if (body.error || !Object.prototype.hasOwnProperty.call(body,"result")) throw new Error("Configured blockchain RPC rejected a project-registration check.");
  return body.result;
}
async function prepareProjectRegistration(db, { actorId, projectId }, request = rpcRequest) {
  const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(Number(projectId));
  if (process.env.BLOCKCHAIN_ENABLED !== "true") throw new Error("Set BLOCKCHAIN_ENABLED=true before preparing blockchain transactions.");
  if (!project) throw new Error("Project was not found.");
  if (project.status !== "Pending Verification" || project.cancelledAt) throw new Error("Only active projects awaiting human verification can be registered on-chain.");
  if (project.blockchainRegistrationStatus === "SUBMITTED") throw new Error("A project registration transaction is already awaiting confirmation.");
  const user = db.prepare("SELECT id, role FROM users WHERE id = ?").get(Number(actorId));
  if (!user || !["admin","reviewer","master_admin"].includes(user.role)) throw new Error("Only an authorized project registrar can register projects on-chain.");
  const delegation = db.prepare("SELECT revokedAt FROM blockchain_role_delegations WHERE userId = ? AND permission = 'PROJECT_REGISTER'").get(Number(actorId));
  const root = db.prepare("SELECT rootUserId FROM master_admin_guard WHERE id = 1").get();
  if (!(root && Number(root.rootUserId) === Number(actorId)) && (!delegation || delegation.revokedAt)) throw new Error("An active PROJECT_REGISTER application delegation is required.");
  const wallet = db.prepare("SELECT walletAddress, chainId FROM wallet_accounts WHERE userId = ?").get(Number(actorId));
  if (!wallet) throw new Error("Link and verify your MetaMask wallet before registering a project on-chain.");
  const rpcUrl = String(process.env.BLOCKCHAIN_RPC_URL || "").trim();
  const contractAddress = String(process.env.BLOCKCHAIN_CONTRACT_ADDRESS || "").trim();
  const chainId = Number(process.env.BLOCKCHAIN_CHAIN_ID);
  if (!rpcUrl || !/^0x[a-fA-F0-9]{40}$/.test(contractAddress) || !Number.isSafeInteger(chainId) || chainId <= 0) throw new Error("Set BLOCKCHAIN_RPC_URL, BLOCKCHAIN_CHAIN_ID and BLOCKCHAIN_CONTRACT_ADDRESS.");
  if (Number(wallet.chainId) !== chainId) throw new Error("Your linked wallet belongs to a different blockchain network.");
  if (Number(BigInt(await request(rpcUrl,"eth_chainId"))) !== chainId) throw new Error("Configured RPC chain does not match BLOCKCHAIN_CHAIN_ID.");
  const code = await request(rpcUrl,"eth_getCode",[contractAddress,"latest"]);
  if (!code || code === "0x") throw new Error("No deployed contract bytecode was found at BLOCKCHAIN_CONTRACT_ADDRESS.");
  const roleHash = await request(rpcUrl,"web3_sha3",["0x"+Buffer.from("PROJECT_REGISTRAR_ROLE").toString("hex")]);
  const hasRoleCall = "0x91d14854" + pad32(roleHash) + wallet.walletAddress.slice(2).toLowerCase().padStart(64,"0");
  const hasRole = await request(rpcUrl,"eth_call",[{to:contractAddress,data:hasRoleCall},"latest"]);
  if (BigInt(hasRole) !== 1n) throw new Error("Your linked wallet does not hold the on-chain PROJECT_REGISTRAR_ROLE. Ask the Master Admin to synchronize your delegation.");
  const projectRef = await request(rpcUrl,"web3_sha3",["0x"+Buffer.from("CarbonChainProject:"+project.id).toString("hex")]);
  if (!/^0x[a-fA-F0-9]{64}$/.test(projectRef)) throw new Error("RPC returned an invalid project reference hash.");
  const metadataURI = "carbonchain://projects/" + project.id;
  const selectorHash = await request(rpcUrl,"web3_sha3",["0x"+Buffer.from("registerProject(bytes32,string)").toString("hex")]);
  const data = encodeRegisterProject(String(selectorHash).slice(0,10),projectRef,metadataURI);
  const payloadHash = "0x"+crypto.createHash("sha256").update(JSON.stringify({projectId:Number(project.id),projectRef,metadataURI,contractAddress:contractAddress.toLowerCase(),chainId,from:wallet.walletAddress.toLowerCase()})).digest("hex");
  return {projectId:Number(project.id),projectRef,metadataURI,from:wallet.walletAddress,chainId,contractAddress,data,payloadHash};
}
async function verifyProjectRegistrationTransaction(db, { actorId, projectId, transactionHash }, request = rpcRequest) {
  if (process.env.BLOCKCHAIN_ENABLED !== "true") throw new Error("Blockchain transaction recording is disabled until BLOCKCHAIN_ENABLED=true.");
  const hash = String(transactionHash || "").trim();
  if (!/^0x[a-fA-F0-9]{64}$/.test(hash)) throw new Error("A valid transaction hash is required.");
  const pending = db.prepare("SELECT * FROM blockchain_project_registration_intents WHERE projectId = ? AND actorId = ? AND status = 'PREPARED' AND createdAt >= datetime('now','-15 minutes') ORDER BY id DESC LIMIT 1").get(Number(projectId),Number(actorId));
  if (!pending) throw new Error("Prepare a project registration before submitting a transaction.");
  const actor = db.prepare("SELECT role FROM users WHERE id = ?").get(Number(actorId));
  if (!actor || !["admin","reviewer","master_admin"].includes(actor.role)) throw new Error("Your account no longer has an operational role.");
  const root = db.prepare("SELECT rootUserId FROM master_admin_guard WHERE id = 1").get();
  const isRoot = Boolean(root && Number(root.rootUserId) === Number(actorId));
  const delegation = db.prepare("SELECT revokedAt FROM blockchain_role_delegations WHERE userId = ? AND permission = 'PROJECT_REGISTER'").get(Number(actorId));
  if (!isRoot && (!delegation || delegation.revokedAt)) throw new Error("Your PROJECT_REGISTER application delegation is no longer active.");
  const wallet = db.prepare("SELECT walletAddress, chainId FROM wallet_accounts WHERE userId = ?").get(Number(actorId));
  if (!wallet || wallet.walletAddress.toLowerCase() !== pending.fromAddress.toLowerCase() || Number(wallet.chainId) !== Number(pending.chainId)) throw new Error("The wallet used to prepare this transaction is no longer linked to your account.");
  const project = db.prepare("SELECT status, cancelledAt FROM projects WHERE id = ?").get(Number(projectId));
  if (!project || project.status !== "Pending Verification" || project.cancelledAt) throw new Error("Project is no longer eligible for on-chain registration.");
  const rpcUrl = String(process.env.BLOCKCHAIN_RPC_URL || "").trim();
  const chainId = Number(process.env.BLOCKCHAIN_CHAIN_ID);
  const contractAddress = String(process.env.BLOCKCHAIN_CONTRACT_ADDRESS || "").trim();
  if (chainId !== Number(pending.chainId) || contractAddress.toLowerCase() !== pending.contractAddress.toLowerCase()) throw new Error("Blockchain configuration changed after this transaction was prepared. Prepare a new transaction.");
  if (Number(BigInt(await request(rpcUrl,"eth_chainId"))) !== chainId) throw new Error("Configured RPC chain ID does not match.");
  const roleHash = await request(rpcUrl,"web3_sha3",["0x"+Buffer.from("PROJECT_REGISTRAR_ROLE").toString("hex")]);
  const roleCall = "0x91d14854" + pad32(roleHash) + wallet.walletAddress.slice(2).toLowerCase().padStart(64,"0");
  const roleResult = await request(rpcUrl,"eth_call",[{to:contractAddress,data:roleCall},"latest"]);
  if (BigInt(roleResult) !== 1n) throw new Error("The linked wallet no longer holds PROJECT_REGISTRAR_ROLE.");
  const tx = await request(rpcUrl,"eth_getTransactionByHash",[hash]);
  if (!tx) throw new Error("RPC cannot find this transaction yet. Wait briefly and retry.");
  if (String(tx.from).toLowerCase() !== pending.fromAddress.toLowerCase() ||
      String(tx.to).toLowerCase() !== contractAddress.toLowerCase() ||
      String(tx.input || tx.data).toLowerCase() !== pending.calldata.toLowerCase() ||
      Number(BigInt(tx.chainId || "0x"+chainId.toString(16))) !== chainId) throw new Error("Transaction sender, contract, network or calldata does not match the prepared project registration.");
  return { transactionHash:hash, operation:"PROJECT_REGISTRATION", projectId:Number(projectId), chainId,
    fromAddress:pending.fromAddress, toAddress:contractAddress, payloadHash:pending.payloadHash,
    idempotencyKey:"project-registration-"+projectId+"-"+hash.toLowerCase(), createdBy:Number(actorId), projectRef:pending.projectRef, intentId:Number(pending.id) };
}
module.exports = { encodeRegisterProject, prepareProjectRegistration, verifyProjectRegistrationTransaction, rpcRequest };
