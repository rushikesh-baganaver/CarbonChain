const crypto = require("node:crypto");
const { rpcRequest } = require("./blockchain-project-registration");

function word(value) {
  const raw = String(value || "").replace(/^0x/i,"").toLowerCase();
  if (!/^[a-f0-9]{1,64}$/.test(raw)) throw new TypeError("Invalid ABI word.");
  return raw.padStart(64,"0");
}
function addressWord(address) {
  const raw=String(address||"").toLowerCase();
  if(!/^0x[a-f0-9]{40}$/.test(raw)) throw new TypeError("Invalid EVM address.");
  return raw.slice(2).padStart(64,"0");
}
function bytes32(value,label="bytes32") {
  const raw=String(value||"").toLowerCase();
  if(!/^0x[a-f0-9]{64}$/.test(raw)) throw new TypeError("Invalid "+label+".");
  return raw;
}
async function selector(signature,request=rpcRequest) {
  const hash=await request(String(process.env.BLOCKCHAIN_RPC_URL||""),"web3_sha3",["0x"+Buffer.from(signature).toString("hex")]);
  if(!/^0x[a-fA-F0-9]{64}$/.test(hash)) throw new Error("RPC returned an invalid function selector.");
  return hash.slice(0,10).toLowerCase();
}
async function readProject(contractAddress,projectRef,request=rpcRequest) {
  const method=await selector("getProject(bytes32)",request);
  const raw=await request(String(process.env.BLOCKCHAIN_RPC_URL||""),"eth_call",[{to:contractAddress,data:method+bytes32(projectRef).slice(2)},"latest"]);
  if(typeof raw!=="string"||!/^0x[a-fA-F0-9]{320,}$/.test(raw)) throw new Error("Contract returned an invalid project record.");
  const data=raw.slice(2);
  return {
    tokenId:BigInt("0x"+data.slice(0,64)),
    registered:BigInt("0x"+data.slice(64,128))===1n,
    verified:BigInt("0x"+data.slice(128,192))===1n,
    active:BigInt("0x"+data.slice(192,256))===1n,
    verificationHash:"0x"+data.slice(256,320)
  };
}
async function context(db,actorId,permission,request=rpcRequest) {
  if(process.env.BLOCKCHAIN_ENABLED!=="true") throw new Error("Set BLOCKCHAIN_ENABLED=true before preparing blockchain transactions.");
  const user=db.prepare("SELECT id,role FROM users WHERE id=?").get(Number(actorId));
  if(!user||!["reviewer","admin","master_admin"].includes(user.role)) throw new Error("An authorised Reviewer or Admin account is required.");
  const root=db.prepare("SELECT rootUserId FROM master_admin_guard WHERE id=1").get();
  const isRoot=Boolean(root&&Number(root.rootUserId)===Number(actorId));
  const delegation=db.prepare("SELECT revokedAt FROM blockchain_role_delegations WHERE userId=? AND permission=?").get(Number(actorId),permission);
  if(!isRoot&&(!delegation||delegation.revokedAt)) throw new Error("An active "+permission+" application delegation is required.");
  const wallet=db.prepare("SELECT walletAddress,chainId FROM wallet_accounts WHERE userId=?").get(Number(actorId));
  if(!wallet) throw new Error("Link your MetaMask wallet before this blockchain action.");
  const rpcUrl=String(process.env.BLOCKCHAIN_RPC_URL||"").trim();
  const contract=String(process.env.BLOCKCHAIN_CONTRACT_ADDRESS||"").trim();
  const chainId=Number(process.env.BLOCKCHAIN_CHAIN_ID);
  if(!rpcUrl||!/^0x[a-fA-F0-9]{40}$/.test(contract)||!Number.isSafeInteger(chainId)||chainId<=0) throw new Error("Blockchain RPC, chain ID and contract address must be configured.");
  if(Number(wallet.chainId)!==chainId) throw new Error("Your linked wallet belongs to a different blockchain network.");
  if(Number(BigInt(await request(rpcUrl,"eth_chainId")))!==chainId) throw new Error("Configured RPC chain ID does not match.");
  const code=await request(rpcUrl,"eth_getCode",[contract,"latest"]);
  if(!code||code==="0x") throw new Error("No deployed contract bytecode was found at the configured address.");
  return {user,wallet,rpcUrl,contract,chainId,isRoot};
}
async function hasRole(address,roleName,request=rpcRequest) {
  const role=await request(String(process.env.BLOCKCHAIN_RPC_URL||""),"web3_sha3",["0x"+Buffer.from(roleName).toString("hex")]);
  const data="0x91d14854"+word(role)+addressWord(address);
  return BigInt(await request(String(process.env.BLOCKCHAIN_RPC_URL||""),"eth_call",[{to:process.env.BLOCKCHAIN_CONTRACT_ADDRESS,data},"latest"]))===1n;
}
async function prepareProjectVerification(db,{actorId,projectId},request=rpcRequest) {
  const project=db.prepare("SELECT * FROM projects WHERE id=?").get(Number(projectId));
  if(!project||project.status!=="Pending Verification"||project.cancelledAt) throw new Error("Project is not eligible for human verification.");
  if(db.prepare("SELECT id FROM blockchain_project_lifecycle_intents WHERE projectId=? AND operation='PROJECT_VERIFICATION' AND status='SUBMITTED' LIMIT 1").get(Number(projectId))) throw new Error("A verification transaction is already awaiting confirmation.");
  if(project.oracleAssessmentStatus!=="READY_FOR_HUMAN_REVIEW"||!project.oracleAssessmentId) throw new Error("A complete evidence-screening result is required before human verification.");
  if(project.blockchainRegistrationStatus!=="CONFIRMED"||!project.blockchainProjectRef) throw new Error("Confirm the project's on-chain registration before recording verification.");
  const ctx=await context(db,actorId,"PROJECT_VERIFY",request);
  if(!await hasRole(ctx.wallet.walletAddress,"VERIFIER_ROLE",request)) throw new Error("Your wallet does not hold the on-chain VERIFIER_ROLE. The Master Admin must synchronize the required application permissions.");
  const onchain=await readProject(ctx.contract,project.blockchainProjectRef,request);
  if(!onchain.registered||!onchain.active||onchain.verified) throw new Error("On-chain project state is not eligible for first verification.");
  const assessment=db.prepare("SELECT responseJson,assessmentId,assessmentStatus FROM oracle_assessments WHERE projectId=? AND assessmentId=?").get(project.id,project.oracleAssessmentId);
  if(!assessment||assessment.assessmentStatus!=="READY_FOR_HUMAN_REVIEW") throw new Error("The latest evidence screening record could not be verified.");
  const digest=await request(ctx.rpcUrl,"web3_sha3",["0x"+Buffer.from(JSON.stringify({
    projectId:Number(project.id),projectRef:project.blockchainProjectRef,
    projectSnapshot:{name:project.name,type:project.type,location:project.location,description:project.description,carbonReduction:project.carbonReduction,evidence:project.evidence},
    assessmentId:assessment.assessmentId,assessmentResponse:JSON.parse(assessment.responseJson),
    reviewerId:Number(actorId),reviewedAt:new Date().toISOString()
  })).toString("hex")]);
  const verificationHash=bytes32(digest,"verification hash");
  const fn=await selector("recordProjectVerification(bytes32,bytes32)",request);
  const data=fn+bytes32(project.blockchainProjectRef).slice(2)+verificationHash.slice(2);
  const payloadHash="0x"+crypto.createHash("sha256").update(JSON.stringify({projectId:Number(project.id),verificationHash,contract:ctx.contract.toLowerCase(),chainId:ctx.chainId,from:ctx.wallet.walletAddress.toLowerCase()})).digest("hex");
  return {projectId:Number(project.id),operation:"PROJECT_VERIFICATION",from:ctx.wallet.walletAddress,chainId:ctx.chainId,contractAddress:ctx.contract,data,payloadHash,verificationHash,projectRef:project.blockchainProjectRef};
}
async function prepareCreditIssuance(db,{actorId,projectId,amount},request=rpcRequest) {
  const project=db.prepare("SELECT * FROM projects WHERE id=?").get(Number(projectId));
  if(!project||project.status!=="Verified"||project.cancelledAt) throw new Error("Only an approved, active project can issue credits.");
  if(db.prepare("SELECT id FROM blockchain_project_lifecycle_intents WHERE projectId=? AND operation='CREDIT_ISSUANCE' AND status='SUBMITTED' LIMIT 1").get(Number(projectId))) throw new Error("A credit issuance transaction is already awaiting confirmation.");
  if(project.blockchainRegistrationStatus!=="CONFIRMED"||!project.blockchainProjectRef) throw new Error("Project registration is not confirmed on-chain.");
  if(!project.blockchainVerificationTx||project.blockchainVerificationStatus!=="CONFIRMED") throw new Error("On-chain human verification must be confirmed before issuing credits.");
  const quantity=String(amount??"").trim();
  if(!/^[1-9]\d*$/.test(quantity)||!Number.isSafeInteger(Number(quantity))) throw new Error("On-chain ERC-1155 issuance currently supports whole-number credits only.");
  if(Number(quantity)>Number(project.carbonReduction)) throw new Error("Issued credits cannot exceed the project's recorded carbon-reduction estimate.");
  const ctx=await context(db,actorId,"CREDIT_ISSUE",request);
  if(!await hasRole(ctx.wallet.walletAddress,"ISSUER_ROLE",request)) throw new Error("Your wallet does not hold the on-chain ISSUER_ROLE. Ask the Master Admin to synchronize your permission.");
  const onchain=await readProject(ctx.contract,project.blockchainProjectRef,request);
  if(!onchain.registered||!onchain.active||!onchain.verified) throw new Error("The smart contract does not consider this project active and verified.");
  const recipientRecord=db.prepare("SELECT walletAddress,chainId FROM wallet_accounts WHERE userId=?").get(Number(project.ownerId));
  if(!recipientRecord||Number(recipientRecord.chainId)!==ctx.chainId) throw new Error("The project owner must link a wallet on the configured blockchain network before credits can be issued.");
  const issuanceRef=await request(ctx.rpcUrl,"web3_sha3",["0x"+Buffer.from("CarbonChainIssuance:"+project.id+":"+crypto.randomUUID()).toString("hex")]);
  const ref=bytes32(issuanceRef,"issuance reference");
  const fn=await selector("issueCredits(bytes32,address,uint256,bytes32)",request);
  const data=fn+bytes32(project.blockchainProjectRef).slice(2)+addressWord(recipientRecord.walletAddress)+word(BigInt(quantity).toString(16))+ref.slice(2);
  const payloadHash="0x"+crypto.createHash("sha256").update(JSON.stringify({projectId:Number(project.id),amount:quantity,recipient:recipientRecord.walletAddress.toLowerCase(),issuanceRef:ref,contract:ctx.contract.toLowerCase(),chainId:ctx.chainId,from:ctx.wallet.walletAddress.toLowerCase()})).digest("hex");
  return {projectId:Number(project.id),operation:"CREDIT_ISSUANCE",from:ctx.wallet.walletAddress,chainId:ctx.chainId,contractAddress:ctx.contract,data,payloadHash,issuanceRef:ref,recipient:recipientRecord.walletAddress,amount:quantity,projectRef:project.blockchainProjectRef};
}
async function verifyLifecycleTransaction(db,{actorId,projectId,transactionHash,operation},request=rpcRequest) {
  const hash=String(transactionHash||"").trim();
  if(!/^0x[a-fA-F0-9]{64}$/.test(hash)) throw new Error("A valid transaction hash is required.");
  const pending=db.prepare("SELECT * FROM blockchain_project_lifecycle_intents WHERE projectId=? AND actorId=? AND operation=? AND status='PREPARED' AND createdAt >= datetime('now','-15 minutes') ORDER BY id DESC LIMIT 1").get(Number(projectId),Number(actorId),operation);
  if(!pending) throw new Error("Prepare the requested blockchain action before submitting a transaction.");
  const ctx=await context(db,actorId,operation==="PROJECT_VERIFICATION"?"PROJECT_VERIFY":"CREDIT_ISSUE",request);
  if(ctx.wallet.walletAddress.toLowerCase()!==pending.fromAddress.toLowerCase()||ctx.chainId!==Number(pending.chainId)||ctx.contract.toLowerCase()!==pending.contractAddress.toLowerCase()) throw new Error("The linked wallet or blockchain configuration changed after preparation.");
  const requiredRole=operation==="PROJECT_VERIFICATION"?"VERIFIER_ROLE":"ISSUER_ROLE";
  if(!await hasRole(ctx.wallet.walletAddress,requiredRole,request)) throw new Error("The linked wallet no longer holds the required on-chain "+requiredRole+".");
  const tx=await request(ctx.rpcUrl,"eth_getTransactionByHash",[hash]);
  if(!tx) throw new Error("RPC cannot find this transaction yet. Wait briefly and retry.");
  if(String(tx.from).toLowerCase()!==pending.fromAddress.toLowerCase()||String(tx.to).toLowerCase()!==pending.contractAddress.toLowerCase()||String(tx.input||tx.data).toLowerCase()!==pending.calldata.toLowerCase()||Number(BigInt(tx.chainId||"0x"+ctx.chainId.toString(16)))!==ctx.chainId) throw new Error("Transaction sender, destination, network or calldata does not match the prepared action.");
  const project=db.prepare("SELECT status,cancelledAt FROM projects WHERE id=?").get(Number(projectId));
  if(!project||project.cancelledAt) throw new Error("Project no longer exists or has been cancelled.");
  if(operation==="PROJECT_VERIFICATION"&&project.status!=="Pending Verification") throw new Error("Project is no longer awaiting verification.");
  if(operation==="CREDIT_ISSUANCE"&&project.status!=="Verified") throw new Error("Project is no longer in the verified state.");
  return {transactionHash:hash,operation,projectId:Number(projectId),chainId:ctx.chainId,fromAddress:pending.fromAddress,toAddress:pending.contractAddress,amount:pending.amount||null,payloadHash:pending.payloadHash,idempotencyKey:"carbonchain-"+operation.toLowerCase()+"-"+projectId+"-"+hash.toLowerCase(),createdBy:Number(actorId),intentId:Number(pending.id)};
}

async function confirmLifecycleTransaction(db,transaction,receipt,request=rpcRequest) {
  const project=db.prepare("SELECT * FROM projects WHERE id=?").get(Number(transaction.projectId));
  if(!project) throw new Error("Project linked to this blockchain transaction no longer exists.");
  if(project.cancelledAt) throw new Error("Project was cancelled before the blockchain transaction was reconciled.");
  if(transaction.operation==="PROJECT_VERIFICATION"&&project.status!=="Pending Verification") throw new Error("Project is no longer awaiting verification.");
  if(transaction.operation==="CREDIT_ISSUANCE"&&project.status!=="Verified") throw new Error("Project is no longer in the verified state.");
  const expectedContract=String(process.env.BLOCKCHAIN_CONTRACT_ADDRESS||"").toLowerCase();
  const logs=Array.isArray(receipt.logs)?receipt.logs:[];
  const signature=transaction.operation==="PROJECT_VERIFICATION"
    ?"ProjectVerificationRecorded(bytes32,bytes32,address)"
    :"CreditsIssued(bytes32,uint256,address,uint256,bytes32)";
  const topic0=await request(String(process.env.BLOCKCHAIN_RPC_URL||""),"web3_sha3",["0x"+Buffer.from(signature).toString("hex")]);
  const event=logs.find(log=>String(log.address||"").toLowerCase()===expectedContract&&Array.isArray(log.topics)&&String(log.topics[0]).toLowerCase()===String(topic0).toLowerCase());
  if(!event) throw new Error("Successful receipt did not contain the expected CarbonChain contract event. Ledger remains submitted for investigation.");
  if(transaction.operation==="PROJECT_VERIFICATION") {
    const verificationHash=String(event.topics[2]||"").toLowerCase();
    const verifier="0x"+String(event.topics[3]||"").slice(-40).toLowerCase();
    if(String(event.topics[1]||"").toLowerCase()!==(project.blockchainProjectRef||"").toLowerCase()||
       verificationHash!==(project.blockchainVerificationHash||"").toLowerCase()||
       verifier!==String(transaction.fromAddress||"").toLowerCase()) throw new Error("Verification event does not match the prepared project, hash or reviewer wallet.");
    db.prepare("UPDATE projects SET status='Verified',blockchainVerificationStatus='CONFIRMED',blockchainVerificationTx=? WHERE id=?")
      .run(transaction.transactionHash,project.id);
    db.prepare("UPDATE blockchain_project_lifecycle_intents SET status='CONFIRMED' WHERE projectId=? AND operation='PROJECT_VERIFICATION' AND status='SUBMITTED'").run(project.id);
    return {verified:true};
  }
  if(transaction.operation==="CREDIT_ISSUANCE") {
    const topics=event.topics;
    const projectRef=String(topics[1]||"").toLowerCase();
    const tokenId=BigInt(topics[2]||"0x0");
    const recipient="0x"+String(topics[3]||"").slice(-40).toLowerCase();
    const data=String(event.data||"").replace(/^0x/,"");
    if(data.length!==128) throw new Error("CreditsIssued event data has an unexpected ABI length.");
    const amount=BigInt("0x"+data.slice(0,64));
    const issuanceRef="0x"+data.slice(64).toLowerCase();
    if(projectRef!==(project.blockchainProjectRef||"").toLowerCase()||
       tokenId.toString()!==String(project.blockchainTokenId)||
       recipient!==String(project.blockchainIssuanceRecipient||"").toLowerCase()||
       amount.toString()!==String(project.blockchainIssuanceAmount)||
       issuanceRef!==(project.blockchainIssuanceRef||"").toLowerCase()) throw new Error("CreditsIssued event does not match the prepared project issuance.");
    db.prepare("UPDATE projects SET status='Issued',issuedCredits=?,blockchainIssuanceStatus='CONFIRMED',blockchainIssuanceTx=? WHERE id=?")
      .run(Number(amount),transaction.transactionHash,project.id);
    db.prepare("UPDATE blockchain_project_lifecycle_intents SET status='CONFIRMED' WHERE projectId=? AND operation='CREDIT_ISSUANCE' AND status='SUBMITTED'").run(project.id);
    return {issued:true,amount:amount.toString(),tokenId:tokenId.toString(),recipient};
  }
  throw new Error("Unsupported project lifecycle transaction operation.");
}

function markLifecycleTransactionFailed(db,transaction) {
  if(transaction.operation==="PROJECT_VERIFICATION") {
    db.prepare("UPDATE projects SET blockchainVerificationStatus='FAILED' WHERE id=? AND blockchainVerificationTx IS NULL").run(Number(transaction.projectId));
    db.prepare("UPDATE blockchain_project_lifecycle_intents SET status='FAILED' WHERE projectId=? AND operation='PROJECT_VERIFICATION' AND status='SUBMITTED'").run(Number(transaction.projectId));
  } else if(transaction.operation==="CREDIT_ISSUANCE") {
    db.prepare("UPDATE projects SET blockchainIssuanceStatus='FAILED' WHERE id=? AND blockchainIssuanceTx IS NULL").run(Number(transaction.projectId));
    db.prepare("UPDATE blockchain_project_lifecycle_intents SET status='FAILED' WHERE projectId=? AND operation='CREDIT_ISSUANCE' AND status='SUBMITTED'").run(Number(transaction.projectId));
  } else if(transaction.operation==="PROJECT_REGISTRATION") {
    db.prepare("UPDATE projects SET blockchainRegistrationStatus='FAILED' WHERE id=? AND blockchainRegistrationTx=?").run(Number(transaction.projectId),transaction.transactionHash);
    db.prepare("UPDATE blockchain_project_registration_intents SET status='FAILED' WHERE projectId=? AND status='SUBMITTED'").run(Number(transaction.projectId));
  }
}

module.exports={prepareProjectVerification,prepareCreditIssuance,verifyLifecycleTransaction,readProject,selector,confirmLifecycleTransaction,markLifecycleTransactionFailed,word,addressWord,bytes32};
