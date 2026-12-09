const crypto = require("crypto");
const chain = require("./blockchain");
const operationJournal = require("./blockchain-operation-journal");

function mountBlockchainRoutes(app, db, requireAuth, requireRole, chainOverride = null) {
  // Optional chain adapter is a test seam; production callers continue using the real module.
  const chain = chainOverride || require('./blockchain');
  const addColumn = (table, column, definition) => {
    const columns = db.prepare("PRAGMA table_info(" + table + ")").all();
    if (!columns.some((c) => c.name === column)) db.prepare("ALTER TABLE " + table + " ADD COLUMN " + column + " " + definition).run();
  };
  db.prepare(`CREATE TABLE IF NOT EXISTS blockchain_wallet_challenges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER NOT NULL,walletAddress TEXT NOT NULL,
    message TEXT NOT NULL,expiresAt TEXT NOT NULL,usedAt TEXT,createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE)`).run();
  db.prepare(`CREATE TABLE IF NOT EXISTS blockchain_wallets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER NOT NULL,address TEXT NOT NULL UNIQUE,
    verifiedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE)`).run();
  db.prepare(`CREATE TABLE IF NOT EXISTS blockchain_operations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,operationType TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'PENDING',
    requestedBy INTEGER NOT NULL,walletAddress TEXT NOT NULL,projectId INTEGER,tokenId TEXT,quantity REAL,
    txHash TEXT UNIQUE,chainId INTEGER,blockNumber INTEGER,logIndex INTEGER,payloadJson TEXT NOT NULL,
    errorMessage TEXT,createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(requestedBy) REFERENCES users(id))`).run();
  operationJournal.ensureSchema(db);
  for (const [table,column,definition] of [
    ["carbon_credits","onchainTokenId","TEXT"],["carbon_credits","chainId","INTEGER"],
    ["carbon_credits","contractAddress","TEXT"],["carbon_credits","issuanceTxHash","TEXT"],
    ["retirement_requests","blockchainStatus","TEXT"],["retirement_requests","retirementReference","TEXT"],
    ["retirement_requests","onchainReference","TEXT"],["retirement_requests","retirementTxHash","TEXT"],
    ["retirement_requests","retirementChainId","INTEGER"],["retirement_requests","retirementBlockNumber","INTEGER"],
    ["retirements","onchainReference","TEXT"],["retirements","txHash","TEXT"],["retirements","chainId","INTEGER"],
    ["retirements","blockNumber","INTEGER"],["retirements","logIndex","INTEGER"],["retirements","contractAddress","TEXT"],
    ["trades","paymentStatus","TEXT"],["trades","estimatedValue","REAL"],["trades","txHash","TEXT"],["trades","chainId","INTEGER"],
    ["projects","blockchainProjectRef","TEXT"],["projects","blockchainRegistrationStatus","TEXT"],
    ["projects","blockchainRegistrationTxHash","TEXT"],["projects","blockchainRegistrationBlockNumber","INTEGER"],
    ["projects","blockchainRegistrationLogIndex","INTEGER"],["projects","blockchainVerificationStatus","TEXT"],
    ["projects","blockchainVerificationHash","TEXT"],["projects","blockchainVerificationTxHash","TEXT"],
    ["projects","blockchainVerificationBlockNumber","INTEGER"],["projects","blockchainVerificationLogIndex","INTEGER"],
    ["projects","blockchainTokenId","TEXT"],["projects","blockchainChainId","INTEGER"],["projects","blockchainContractAddress","TEXT"]
  ]) addColumn(table,column,definition);

  const walletFor = (userId) => db.prepare("SELECT * FROM blockchain_wallets WHERE userId=? ORDER BY verifiedAt DESC LIMIT 1").get(userId) || null;
  const payloadFor = (op) => { try { return JSON.parse(op.payloadJson || "{}"); } catch (_) { return {}; } };
  const saveOp = (type,userId,wallet,payload,projectId=null,tokenId=null,quantity=null) => {
    const r=db.prepare("INSERT INTO blockchain_operations (operationType,requestedBy,walletAddress,payloadJson,projectId,tokenId,quantity) VALUES (?,?,?,?,?,?,?)")
      .run(type,userId,wallet,JSON.stringify(payload),projectId,tokenId,quantity);
    return db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(r.lastInsertRowid);
  };
  const operationDependencyGroup = operation => {
    const payload = payloadFor(operation);
    if (["PROJECT_REGISTRATION","PROJECT_VERIFICATION","ISSUANCE_CAP","ISSUANCE"].includes(operation.operationType) && operation.projectId) {
      return "PROJECT:" + operation.projectId;
    }
    if (operation.operationType === "MARKET_TRANSFER" && operation.tokenId) return "TOKEN:" + operation.tokenId;
    if (operation.operationType === "RETIREMENT" && payload.requestId) return "RETIREMENT_REQUEST:" + payload.requestId;
    if (operation.operationType === "ROLE_UPDATE" && payload.targetAddress && payload.role) {
      return "ROLE:" + payload.targetAddress.toLowerCase() + ":" + payload.role;
    }
    if (operation.operationType === "PLATFORM_CONTROL") return "PLATFORM_CONTROL";
    if (operation.operationType === "APPROVAL" && payload.holderAddress && payload.operatorAddress) {
      return "APPROVAL:" + payload.holderAddress.toLowerCase() + ":" + payload.operatorAddress.toLowerCase();
    }
    return null;
  };
  const journalOperationIntent = (operation, metadata = {}) => {
    const payload = payloadFor(operation);
    const groups = [operationDependencyGroup(operation)];
    if (operation.operationType === "MARKET_TRANSFER" && payload.delegated) {
      groups.push("ROLE:" + operation.walletAddress.toLowerCase() + ":MARKET_OPERATOR_ROLE");
      groups.push("APPROVAL:" + payload.sellerAddress.toLowerCase() + ":" + operation.walletAddress.toLowerCase());
    }
    if (operation.operationType === "RETIREMENT" && payload.delegated) {
      groups.push("ROLE:" + operation.walletAddress.toLowerCase() + ":RETIREMENT_OPERATOR_ROLE");
      groups.push("APPROVAL:" + payload.holderAddress.toLowerCase() + ":" + operation.walletAddress.toLowerCase());
    }
    for (const dependencyGroup of new Set(groups.filter(Boolean))) {
      operationJournal.recordEffect(db, operation, {
        phase: "INTENT", tableName: "blockchain_operations", rowKey: { id: operation.id },
        fields: { status: true, txHash: true, chainId: true, updatedAt: true },
        before: null, after: operation, effectKind: "INSERT", dependencyGroup, metadata
      });
    }
  };
  const envelope = (op,data) => ({operationId:op.id,operationType:op.operationType,chainId:chain.config().chainId,from:op.walletAddress,to:chain.config().contractAddress,data,value:"0x0"});
  const positiveInteger = (v,label) => { const n=Number(v); if(!Number.isSafeInteger(n)||n<=0)throw new Error(label+" must be a positive whole number of credits."); return n; };
  const event = (receipt,name,predicate) => receipt.events.find(e=>e.name===name&&predicate(e.args));
  async function requireOperationalWallet(wallet, roleName, ready) {
    if (wallet.address.toLowerCase() === ready.masterAdmin.toLowerCase()) return;
    const roleHash = chain.ROLE_HASHES[roleName];
    if (!roleHash || !(await ready.contract.hasRole(roleHash, wallet.address))) {
      throw new Error("Master Admin has not delegated " + roleName + " to this wallet.");
    }
  }

  app.get("/api/blockchain/status",requireAuth,async(req,res)=>{
    const status=await chain.getStatus(),wallet=walletFor(req.user.id);
    const onchainCredits=Number(db.prepare("SELECT COUNT(*) AS count FROM carbon_credits WHERE contractAddress IS NOT NULL").get().count)>0;
    const onchainOperations=Number(db.prepare("SELECT COUNT(*) AS count FROM blockchain_operations WHERE status IN ('PENDING','SUBMITTED','CONFIRMED')").get().count)>0;
    const protectedRecords=onchainCredits||onchainOperations;
    res.json({...status,protectedRecords,message:!status.enabled&&protectedRecords?"Blockchain integration is currently disabled, but on-chain records exist. Re-enable the verified network configuration before any wallet or ledger operations.":status.message,wallet:wallet?{address:wallet.address,verifiedAt:wallet.verifiedAt}:null});
  });

  app.post("/api/blockchain/wallet/challenge",requireAuth,(req,res)=>{
    try{
      const address=chain.normalizeAddress(req.body.address),nonce=crypto.randomBytes(24).toString("hex");
      const expiresAt=new Date(Date.now()+5*60*1000).toISOString();
      const message=["CarbonChain wallet ownership verification","Account: "+req.user.id,"Wallet: "+address,"Nonce: "+nonce,"Expires: "+expiresAt,"This proves wallet control only; it does not authorize a transaction."].join("\n");
      const r=db.prepare("INSERT INTO blockchain_wallet_challenges (userId,walletAddress,message,expiresAt) VALUES (?,?,?,?)").run(req.user.id,address,message,expiresAt);
      res.status(201).json({challengeId:r.lastInsertRowid,address,message,expiresAt});
    }catch(e){res.status(400).json({message:e.message});}
  });

  app.post("/api/blockchain/wallet/verify",requireAuth,async(req,res)=>{
    try{
      const c=db.prepare("SELECT * FROM blockchain_wallet_challenges WHERE id=? AND userId=?").get(Number(req.body.challengeId),req.user.id);
      if(!c||c.usedAt||new Date(c.expiresAt)<=new Date())return res.status(400).json({message:"Challenge is invalid, expired or already used."});
      const recovered=chain.verifyWalletMessage(c.message,String(req.body.signature||""));
      if(recovered.toLowerCase()!==c.walletAddress.toLowerCase())return res.status(403).json({message:"Wallet signature does not match the requested address."});
      const existingLink=db.prepare("SELECT userId FROM blockchain_wallets WHERE address=?").get(recovered);
      if(existingLink&&Number(existingLink.userId)!==Number(req.user.id))return res.status(409).json({message:"This wallet is already linked to another CarbonChain account. Unlink it from that account first."});
      const currentWallet=walletFor(req.user.id);
      if(req.user.role==="master_admin"&&currentWallet&&currentWallet.address.toLowerCase()!==recovered.toLowerCase()){
        const protectedRecords=Number(db.prepare("SELECT COUNT(*) AS count FROM carbon_credits WHERE contractAddress IS NOT NULL").get().count)>0||
          Number(db.prepare("SELECT COUNT(*) AS count FROM blockchain_operations WHERE status IN ('PENDING','SUBMITTED','CONFIRMED')").get().count)>0;
        if(chain.config().enabled||protectedRecords){
          const ready=chain.config().enabled?await chain.assertReady():null;
          if(!ready||currentWallet.address.toLowerCase()===ready.masterAdmin.toLowerCase())return res.status(409).json({message:"The Master Admin root wallet is protected while blockchain mode or on-chain records are active. Do not replace it without a reviewed governance migration."});
        }
      }
      db.transaction(()=>{
        db.prepare("UPDATE blockchain_wallet_challenges SET usedAt=CURRENT_TIMESTAMP WHERE id=? AND usedAt IS NULL").run(c.id);
        db.prepare("INSERT INTO blockchain_wallets (userId,address) VALUES (?,?) ON CONFLICT(address) DO UPDATE SET verifiedAt=CURRENT_TIMESTAMP").run(req.user.id,recovered);
      })();
      res.json({message:"Wallet verified and linked.",wallet:{address:recovered}});
    }catch(e){res.status(400).json({message:e.message||"Wallet verification failed."});}
  });

  app.delete("/api/blockchain/wallet",requireAuth,async(req,res)=>{
    try{
      const wallet=walletFor(req.user.id);
      if(!wallet)return res.json({message:"No linked wallet was found."});
      const pending=db.prepare("SELECT id FROM blockchain_operations WHERE walletAddress=? AND status IN ('PENDING','SUBMITTED') LIMIT 1").get(wallet.address);
      if(pending)return res.status(409).json({message:"This wallet has a pending blockchain operation. Reconcile it before unlinking."});
      const protectedRecords=Number(db.prepare("SELECT COUNT(*) AS count FROM carbon_credits WHERE contractAddress IS NOT NULL").get().count)>0||
        Number(db.prepare("SELECT COUNT(*) AS count FROM blockchain_operations WHERE status IN ('PENDING','SUBMITTED','CONFIRMED')").get().count)>0;
      if(req.user.role==="master_admin"&&(chain.config().enabled||protectedRecords)){
        const ready=chain.config().enabled?await chain.assertReady():null;
        if(!ready||wallet.address.toLowerCase()===ready.masterAdmin.toLowerCase())return res.status(409).json({message:"The Master Admin root wallet is protected while blockchain mode or on-chain records are active. Do not unlink it without a reviewed governance migration."});
      }
      const r=db.prepare("DELETE FROM blockchain_wallets WHERE userId=?").run(req.user.id);
      res.json({message:r.changes?"Wallet unlinked.":"No linked wallet was found."});
    }catch(e){res.status(400).json({message:e.message||"Could not unlink wallet."});}
  });

  async function masterWallet(userId){
    const wallet=walletFor(userId); if(!wallet)throw new Error("Master Admin must link and verify the root wallet.");
    const ready=await chain.assertReady();
    if(wallet.address.toLowerCase()!==ready.masterAdmin.toLowerCase())throw new Error("Linked wallet is not the immutable contract Master Admin.");
    return {wallet,ready};
  }
  app.get("/api/master-admin/blockchain/roles",requireAuth,requireRole("master_admin"),async(req,res)=>{
    try{
      const {ready}=await masterWallet(req.user.id);
      const users=db.prepare("SELECT u.id,u.username,u.role,w.address FROM users u LEFT JOIN blockchain_wallets w ON w.userId=u.id WHERE u.email IS NOT NULL ORDER BY u.id").all();
      const rows=[];
      for(const u of users){const assigned={};if(u.address)for(const role of chain.ROLE_NAMES)assigned[role]=await ready.contract.hasRole(chain.ROLE_HASHES[role],u.address);rows.push({...u,assigned});}
      res.json({masterAdmin:ready.masterAdmin,roles:rows});
    }catch(e){res.status(400).json({message:e.message});}
  });
  app.post("/api/master-admin/blockchain/role-intents",requireAuth,requireRole("master_admin"),async(req,res)=>{
    try{
      const {wallet,ready}=await masterWallet(req.user.id),targetId=Number(req.body.targetUserId),role=String(req.body.role||""),enabled=req.body.enabled===true;
      if(!chain.ROLE_NAMES.includes(role))return res.status(400).json({message:"Unsupported operational role."});
      const target=db.prepare("SELECT id,username,role FROM users WHERE id=? AND email IS NOT NULL").get(targetId);
      if(!target)return res.status(404).json({message:"Target account not found."});
      if(enabled&&!["admin","reviewer","master_admin"].includes(target.role))return res.status(403).json({message:"Only Admins, Reviewers or the Master Admin can receive delegated blockchain operational roles. Revocation remains available for former staff."});
      const targetWallet=walletFor(targetId);if(!targetWallet)return res.status(409).json({message:"Target user must verify a wallet first."});
      const data=chain.encodeRoleUpdate(targetWallet.address,role,enabled);
      const op=db.transaction(()=>{const created=saveOp("ROLE_UPDATE",req.user.id,wallet.address,{targetId,targetAddress:targetWallet.address,role,enabled,data});operationJournal.recordEffect(db,created,{phase:"INTENT",tableName:"blockchain_operations",rowKey:{id:created.id},fields:{status:true,txHash:true,chainId:true,updatedAt:true},before:null,after:created,effectKind:"INSERT",dependencyGroup:operationDependencyGroup(created),metadata:{chainId:ready.chainId,contractAddress:ready.cfg.contractAddress}});return created;})();
      res.status(201).json({target,transaction:envelope(op,data)});
    }catch(e){res.status(400).json({message:e.message});}
  });
  app.post("/api/master-admin/blockchain/control-intents",requireAuth,requireRole("master_admin"),async(req,res)=>{
    try{
      const {wallet,ready}=await masterWallet(req.user.id),action=String(req.body.action||"");
      if(!["pause","unpause"].includes(action))return res.status(400).json({message:"Action must be pause or unpause."});
      const data=chain.iface.encodeFunctionData(action==="pause"?"pausePlatform":"unpausePlatform",[]);
      const op=db.transaction(()=>{const created=saveOp("PLATFORM_CONTROL",req.user.id,wallet.address,{action,data});operationJournal.recordEffect(db,created,{phase:"INTENT",tableName:"blockchain_operations",rowKey:{id:created.id},fields:{status:true,txHash:true,chainId:true,updatedAt:true},before:null,after:created,effectKind:"INSERT",dependencyGroup:operationDependencyGroup(created),metadata:{chainId:ready.chainId,contractAddress:ready.cfg.contractAddress}});return created;})();
      res.status(201).json({transaction:envelope(op,data),paused:ready.paused});
    }catch(e){res.status(400).json({message:e.message});}
  });

  app.post("/api/blockchain/projects/:projectId/registration-intents",requireAuth,requireRole("reviewer","admin","master_admin"),async(req,res)=>{
    try{
      const projectId=Number(req.params.projectId),project=db.prepare("SELECT * FROM projects WHERE id=?").get(projectId);
      if(!project)return res.status(404).json({message:"Project not found."});
      if(project.status!=="Pending Verification"||project.cancelledAt)return res.status(409).json({message:"Only active projects awaiting human review can be registered on-chain."});
      if(project.oracleAssessmentStatus!=="READY_FOR_HUMAN_REVIEW"||!project.oracleAssessmentId)return res.status(409).json({message:"A completed preliminary evidence-screening assessment is required before registration."});
      if(project.blockchainRegistrationStatus==="CONFIRMED")return res.status(409).json({message:"Project is already registered on-chain."});
      if(db.prepare("SELECT id FROM blockchain_operations WHERE operationType='PROJECT_REGISTRATION' AND projectId=? AND status IN ('PENDING','SUBMITTED')").get(projectId))return res.status(409).json({message:"A project-registration transaction is already pending."});
      const wallet=walletFor(req.user.id);if(!wallet)throw new Error("Registrar must link and verify a wallet first.");
      const ready=await chain.assertReady();await requireOperationalWallet(wallet,"PROJECT_REGISTRAR_ROLE",ready);
      const projectRef=chain.projectReference(projectId),metadataURI="carbonchain://projects/"+projectId;
      const onchain=await ready.contract.getProject(projectRef);
      if(onchain.registered)throw new Error("This deterministic project reference is already registered on-chain. Reconcile the existing transaction before retrying.");
      const data=chain.encodeProjectRegistration(projectRef,metadataURI);
      const op=db.transaction(()=>{
        const created=saveOp("PROJECT_REGISTRATION",req.user.id,wallet.address,{projectId,projectRef,metadataURI,data},projectId,null,null);
        const before=db.prepare("SELECT * FROM projects WHERE id=?").get(projectId);
        db.prepare("UPDATE projects SET blockchainProjectRef=?,blockchainRegistrationStatus='PENDING',blockchainChainId=?,blockchainContractAddress=? WHERE id=?")
          .run(projectRef,ready.chainId,ready.cfg.contractAddress,projectId);
        const after=db.prepare("SELECT * FROM projects WHERE id=?").get(projectId);
        operationJournal.recordEffect(db,created,{
          phase:"INTENT",tableName:"projects",rowKey:{id:projectId},
          fields:{blockchainProjectRef:true,blockchainRegistrationStatus:true,blockchainChainId:true,blockchainContractAddress:true},
          before,after,dependencyGroup:"PROJECT:"+projectId
        });
        return created;
      })();
      res.status(201).json({message:"Project registration transaction prepared. The contract allocates the token ID; the database will record it only after receipt confirmation.",projectRef,transaction:envelope(op,data)});
    }catch(e){res.status(400).json({message:e.message||"Could not prepare project registration."});}
  });

  app.post("/api/blockchain/projects/:projectId/verification-intents",requireAuth,requireRole("reviewer","admin","master_admin"),async(req,res)=>{
    try{
      const projectId=Number(req.params.projectId),project=db.prepare("SELECT * FROM projects WHERE id=?").get(projectId);
      if(!project)return res.status(404).json({message:"Project not found."});
      if(project.status!=="Pending Verification"||project.cancelledAt)return res.status(409).json({message:"Project is not eligible for human verification."});
      if(project.oracleAssessmentStatus!=="READY_FOR_HUMAN_REVIEW"||!project.oracleAssessmentId)return res.status(409).json({message:"A completed preliminary evidence-screening assessment is required before human verification."});
      if(project.blockchainRegistrationStatus!=="CONFIRMED"||!project.blockchainProjectRef||!project.blockchainTokenId)return res.status(409).json({message:"Confirm on-chain project registration before verification."});
      if(project.blockchainVerificationStatus==="CONFIRMED")return res.status(409).json({message:"Project is already verified on-chain."});
      if(db.prepare("SELECT id FROM blockchain_operations WHERE operationType='PROJECT_VERIFICATION' AND projectId=? AND status IN ('PENDING','SUBMITTED')").get(projectId))return res.status(409).json({message:"A project-verification transaction is already pending."});
      const wallet=walletFor(req.user.id);if(!wallet)throw new Error("Reviewer must link and verify a wallet first.");
      const ready=await chain.assertReady();await requireOperationalWallet(wallet,"VERIFIER_ROLE",ready);
      const onchain=await ready.contract.getProject(project.blockchainProjectRef);
      if(!onchain.registered||!onchain.active||onchain.verified)throw new Error("On-chain project state is not eligible for first verification.");
      const assessment=db.prepare("SELECT assessmentId,assessmentStatus,responseJson FROM oracle_assessments WHERE projectId=? AND assessmentId=?")
        .get(projectId,project.oracleAssessmentId);
      if(!assessment||assessment.assessmentStatus!=="READY_FOR_HUMAN_REVIEW")throw new Error("The latest evidence-screening record is missing or no longer eligible.");
      let assessmentResponse;try{assessmentResponse=JSON.parse(assessment.responseJson);}catch{throw new Error("The stored Oracle assessment is not valid JSON.");}
      const snapshot={
        projectId,projectRef:project.blockchainProjectRef,
        project:{name:project.name,type:project.type,location:project.location,description:project.description,carbonReduction:project.carbonReduction,evidence:project.evidence},
        assessment:{assessmentId:assessment.assessmentId,status:assessment.assessmentStatus,response:assessmentResponse},
        reviewerId:req.user.id
      };
      const verificationHash=chain.hashProjectSnapshot(snapshot),data=chain.encodeProjectVerification(project.blockchainProjectRef,verificationHash);
      const op=db.transaction(()=>{
        const created=saveOp("PROJECT_VERIFICATION",req.user.id,wallet.address,{projectId,projectRef:project.blockchainProjectRef,onchainTokenId:project.blockchainTokenId,verificationHash,data},projectId,project.blockchainTokenId,null);
        const before=db.prepare("SELECT * FROM projects WHERE id=?").get(projectId);
        db.prepare("UPDATE projects SET blockchainVerificationStatus='PENDING',blockchainVerificationHash=? WHERE id=?").run(verificationHash,projectId);
        const after=db.prepare("SELECT * FROM projects WHERE id=?").get(projectId);
        operationJournal.recordEffect(db,created,{
          phase:"INTENT",tableName:"projects",rowKey:{id:projectId},
          fields:{blockchainVerificationStatus:true,blockchainVerificationHash:true},
          before,after,dependencyGroup:"PROJECT:"+projectId
        });
        return created;
      })();
      res.status(201).json({message:"Human-review digest prepared. The project will become Verified only after the exact on-chain verification event is confirmed.",verificationHash,transaction:envelope(op,data)});
    }catch(e){res.status(400).json({message:e.message||"Could not prepare project verification."});}
  });

  app.post("/api/master-admin/blockchain/issuance-cap-intents",requireAuth,requireRole("master_admin"),async(req,res)=>{
    try{
      const {wallet,ready}=await masterWallet(req.user.id);
      const projectId=Number(req.body.projectId),project=db.prepare("SELECT * FROM projects WHERE id=?").get(projectId);
      if(!project)return res.status(404).json({message:"Project not found."});
      if(project.status!=="Issued"||Number(project.tokenizedCredits)>0)return res.status(409).json({message:"Project must be issued and not already tokenized."});
      if(project.blockchainRegistrationStatus!=="CONFIRMED"||project.blockchainVerificationStatus!=="CONFIRMED"||!project.blockchainTokenId)return res.status(409).json({message:"On-chain registration and human verification must be confirmed before setting an issuance cap."});
      const onchainTokenId=String(project.blockchainTokenId);
      const cap=positiveInteger(project.issuedCredits,"Verified issued credit quantity");
      if(db.prepare("SELECT id FROM blockchain_operations WHERE operationType='ISSUANCE' AND projectId=? AND status IN ('PENDING','SUBMITTED','CONFIRMED')").get(projectId))return res.status(409).json({message:"An issuance operation already exists for this project."});
      if(db.prepare("SELECT id FROM blockchain_operations WHERE operationType='ISSUANCE_CAP' AND projectId=? AND status IN ('PENDING','SUBMITTED')").get(projectId))return res.status(409).json({message:"An issuance-cap transaction is already pending for this project."});
      const currentCap=await ready.contract.issuanceCap(BigInt(onchainTokenId));
      if(currentCap===BigInt(cap))return res.status(409).json({message:"The exact Master Admin issuance cap is already set."});
      const data=chain.encodeIssuanceCap(onchainTokenId,cap);
      const op=db.transaction(()=>{
        const created=saveOp("ISSUANCE_CAP",req.user.id,wallet.address,{projectId,onchainTokenId,cap,data},projectId,null,cap);
        operationJournal.recordEffect(db,created,{
          phase:"INTENT",tableName:"blockchain_operations",rowKey:{id:created.id},
          fields:{status:true,txHash:true,chainId:true,updatedAt:true},
          before:null,after:created,effectKind:"INSERT",
          dependencyGroup:operationDependencyGroup(created),metadata:{chainId:ready.chainId,contractAddress:ready.cfg.contractAddress}
        });
        return created;
      })();
      res.status(201).json({message:"Master Admin cap transaction prepared. No issuer can mint more or less than this approved amount.",transaction:envelope(op,data),currentCap:String(currentCap),approvedCap:cap});
    }catch(e){res.status(400).json({message:e.message});}
  });

  app.post("/api/blockchain/issuance-intents",requireAuth,requireRole("reviewer","admin","master_admin"),async(req,res)=>{
    try{
      const id=Number(req.body.projectId),project=db.prepare("SELECT * FROM projects WHERE id=?").get(id);
      if(!project)return res.status(404).json({message:"Project not found."});
      if(project.status!=="Issued"||Number(project.tokenizedCredits)>0)return res.status(409).json({message:"Project must be issued and not already tokenized."});
      if(project.blockchainRegistrationStatus!=="CONFIRMED"||project.blockchainVerificationStatus!=="CONFIRMED"||!project.blockchainTokenId)return res.status(409).json({message:"On-chain project registration and human verification must be confirmed before credit issuance."});
      if(db.prepare("SELECT id FROM blockchain_operations WHERE operationType='ISSUANCE' AND projectId=? AND status IN ('PENDING','SUBMITTED')").get(id))return res.status(409).json({message:"An issuance transaction is already pending for this project."});
      const credits=positiveInteger(project.issuedCredits,"Issued quantity"),price=Number(req.body.pricePerCredit);
      if(!Number.isFinite(price)||price<=0)return res.status(400).json({message:"A valid marketplace price is required."});
      const issuer=walletFor(req.user.id);if(!issuer)throw new Error("Issuer must verify a wallet.");
      const ready=await chain.assertReady();await requireOperationalWallet(issuer,"ISSUER_ROLE",ready);
      const sellerId=project.ownerId||req.user.id,seller=walletFor(sellerId);if(!seller)throw new Error("Project owner must verify a wallet to receive credits.");
      const onchainTokenId=String(project.blockchainTokenId);
      const approvedCap=await ready.contract.issuanceCap(BigInt(onchainTokenId));
      if(approvedCap!==BigInt(credits))throw new Error("The Master Admin must set the exact on-chain issuance cap to "+credits+" before a delegated issuer can mint this project.");
      const tokenId="CC-"+id+"-"+Date.now(),data=chain.encodeIssuance(seller.address,onchainTokenId,credits);
      const op=db.transaction(()=>{
        const created=saveOp("ISSUANCE",req.user.id,issuer.address,{projectId:id,sellerId,recipient:seller.address,tokenId,onchainTokenId,credits,price,data},id,tokenId,credits);
        operationJournal.recordEffect(db,created,{phase:"INTENT",tableName:"blockchain_operations",rowKey:{id:created.id},fields:{status:true,txHash:true,chainId:true,updatedAt:true},before:null,after:created,effectKind:"INSERT",dependencyGroup:operationDependencyGroup(created),metadata:{chainId:ready.chainId,contractAddress:ready.cfg.contractAddress}});
        return created;
      })();
      res.status(201).json({message:"Submit this transaction from the delegated issuer wallet. The database balance is created only after receipt verification.",tokenId,transaction:envelope(op,data)});
    }catch(e){res.status(400).json({message:e.message});}
  });

  app.post("/api/blockchain/marketplace/transfer-intents",requireAuth,async(req,res)=>{
    try{
      const tokenId=String(req.body.tokenId||""),quantity=positiveInteger(req.body.credits,"Quantity");
      const token=db.prepare("SELECT c.*,p.ownerId AS sellerId,p.status AS projectStatus FROM carbon_credits c JOIN projects p ON p.id=c.projectId WHERE c.tokenId=?").get(tokenId);
      if(!token||token.projectStatus==="Cancelled")return res.status(404).json({message:"Active token listing not found."});
      const sellerId=token.sellerId;if(!sellerId||sellerId===req.user.id)return res.status(400).json({message:"Invalid seller for this transfer."});
      if(quantity>Number(token.availableCredits))return res.status(409).json({message:"Insufficient listed quantity."});
      const seller=walletFor(sellerId),buyer=walletFor(req.user.id);if(!seller||!buyer)throw new Error("Buyer and seller must both verify wallets.");
      const ready=await chain.assertReady(),onchainId=token.onchainTokenId||token.projectId;
      if(await ready.contract.balanceOf(seller.address,BigInt(onchainId))<BigInt(quantity))throw new Error("Seller's on-chain balance is insufficient.");
      const data=chain.encodeTransfer(seller.address,buyer.address,onchainId,quantity);
      const op=db.transaction(()=>{
        const created=saveOp("MARKET_TRANSFER",req.user.id,seller.address,{sellerId,buyerId:req.user.id,sellerAddress:seller.address,buyerAddress:buyer.address,price:token.pricePerCredit,onchainTokenId:String(onchainId),data},token.projectId,tokenId,quantity);
        journalOperationIntent(created,{chainId:ready.chainId,contractAddress:ready.cfg.contractAddress});
        const notificationId=db.prepare("INSERT INTO notifications (userId,projectId,tokenId,type,title,message) VALUES (?,?,?,?,?,?)")
          .run(sellerId,token.projectId,tokenId,"BLOCKCHAIN_TRANSFER_REQUEST","On-chain transfer requested","Transfer operation #"+created.id+" requires your wallet signature. Payment is not processed by this prototype.").lastInsertRowid;
        const notification=db.prepare("SELECT * FROM notifications WHERE id=?").get(notificationId);
        operationJournal.recordEffect(db,created,{phase:"INTENT",tableName:"notifications",rowKey:{id:notificationId},
          fields:{id:true,userId:true,projectId:true,tokenId:true,type:true,title:true,message:true},
          before:null,after:notification,effectKind:"INSERT",dependencyGroup:"TRANSFER:"+created.id});
        return created;
      })();
      res.status(201).json({transaction:envelope(op,data),message:"Seller must sign and submit this ERC-1155 transfer. INR payment is outside this prototype."});
    }catch(e){res.status(400).json({message:e.message});}
  });



  // Holders explicitly approve a delegated operator. Approval is separate from
  // Master Admin role delegation and can be revoked by the holder at any time.
  app.post("/api/blockchain/approval-intents",requireAuth,async(req,res)=>{
    try{
      const holder=walletFor(req.user.id);if(!holder)throw new Error("Verify the holder wallet first.");
      const operatorAddress=chain.normalizeAddress(req.body.operatorAddress),approved=req.body.approved!==false;
      const data=chain.encodeApproval(operatorAddress,approved),op=db.transaction(()=>{const created=saveOp("APPROVAL",req.user.id,holder.address,{holderAddress:holder.address,operatorAddress,approved,data});operationJournal.recordEffect(db,created,{phase:"INTENT",tableName:"blockchain_operations",rowKey:{id:created.id},fields:{status:true,txHash:true,chainId:true,updatedAt:true},before:null,after:created,effectKind:"INSERT",dependencyGroup:operationDependencyGroup(created)});return created;})();
      res.status(201).json({transaction:envelope(op,data),message:approved?"Submit this approval transaction from the holder wallet.":"Submit this revocation transaction from the holder wallet."});
    }catch(e){res.status(400).json({message:e.message});}
  });

  app.post("/api/blockchain/marketplace/delegated-transfer-intents",requireAuth,requireRole("reviewer","admin","master_admin"),async(req,res)=>{
    try{
      const tokenId=String(req.body.tokenId||""),quantity=positiveInteger(req.body.credits,"Quantity");
      const token=db.prepare("SELECT c.*,p.ownerId AS sellerId,p.status AS projectStatus FROM carbon_credits c JOIN projects p ON p.id=c.projectId WHERE c.tokenId=?").get(tokenId);
      if(!token||token.projectStatus==="Cancelled"||!token.sellerId)return res.status(404).json({message:"Active seller listing not found."});
      if(quantity>Number(token.availableCredits))return res.status(409).json({message:"Insufficient listed quantity."});
      const operator=walletFor(req.user.id),seller=walletFor(token.sellerId),buyer=walletFor(Number(req.body.buyerId));
      if(!operator||!seller||!buyer)throw new Error("Operator, seller and buyer must all verify their wallets.");
      if(!(await chain.hasRole("MARKET_OPERATOR_ROLE",operator.address)))throw new Error("Master Admin has not delegated MARKET_OPERATOR_ROLE to this wallet.");
      const ready=await chain.assertReady();
      if(!(await ready.contract.isApprovedForAll(seller.address,operator.address)))throw new Error("The seller must approve this operator wallet with setApprovalForAll first.");
      const onchainId=token.onchainTokenId||token.projectId;
      const data=chain.encodeDelegatedTransfer(seller.address,buyer.address,onchainId,quantity);
      const op=db.transaction(()=>{
        const created=saveOp("MARKET_TRANSFER",req.user.id,operator.address,{sellerId:token.sellerId,buyerId:Number(req.body.buyerId),sellerAddress:seller.address,buyerAddress:buyer.address,price:token.pricePerCredit,onchainTokenId:String(onchainId),delegated:true,data},token.projectId,tokenId,quantity);
        journalOperationIntent(created,{chainId:ready.chainId,contractAddress:ready.cfg.contractAddress});
        return created;
      })();
      res.status(201).json({transaction:envelope(op,data),message:"Delegated transfer prepared. The seller's prior approval and Master Admin role delegation are both required. Payment remains off-chain."});
    }catch(e){res.status(400).json({message:e.message});}
  });

  app.post("/api/blockchain/retirement-operator-intents/:requestId",requireAuth,requireRole("reviewer","admin","master_admin"),async(req,res)=>{
    try{
      const request=db.prepare("SELECT * FROM retirement_requests WHERE id=?").get(Number(req.params.requestId));
      if(!request)return res.status(404).json({message:"Retirement request not found."});
      if(request.status!=="Approved"||request.blockchainStatus!=="AWAITING_HOLDER_TRANSACTION")return res.status(409).json({message:"Retirement request is not approved and awaiting execution."});
      const operator=walletFor(req.user.id),holder=walletFor(request.userId);
      if(!operator||!holder)throw new Error("Operator and holder must verify their wallets.");
      if(!(await chain.hasRole("RETIREMENT_OPERATOR_ROLE",operator.address)))throw new Error("Master Admin has not delegated RETIREMENT_OPERATOR_ROLE to this wallet.");
      const ready=await chain.assertReady();
      if(!(await ready.contract.isApprovedForAll(holder.address,operator.address)))throw new Error("Holder must approve this operator wallet with setApprovalForAll first.");
      const token=db.prepare("SELECT onchainTokenId,projectId FROM carbon_credits WHERE tokenId=?").get(request.tokenId);
      if(!token)throw new Error("Credit batch is not linked to the blockchain.");
      const reference=request.onchainReference||("0x"+crypto.randomBytes(32).toString("hex"));
      const humanReference=request.retirementReference||("RET-CHAIN-"+request.id);
      const onchainId=token.onchainTokenId||token.projectId;
      const data=chain.encodeDelegatedRetirement(holder.address,onchainId,positiveInteger(request.credits,"Retirement quantity"),reference);
      const op=db.transaction(()=>{
        const created=saveOp("RETIREMENT",req.user.id,operator.address,{requestId:request.id,holderAddress:holder.address,onchainTokenId:String(onchainId),onchainReference:reference,humanReference,delegated:true,data},request.projectId,request.tokenId,request.credits);
        journalOperationIntent(created,{chainId:ready.chainId,contractAddress:ready.cfg.contractAddress});
        const before=db.prepare("SELECT * FROM retirement_requests WHERE id=?").get(request.id);
        db.prepare("UPDATE retirement_requests SET retirementReference=?,onchainReference=? WHERE id=?").run(humanReference,reference,request.id);
        const after=db.prepare("SELECT * FROM retirement_requests WHERE id=?").get(request.id);
        operationJournal.recordEffect(db,created,{phase:"INTENT",tableName:"retirement_requests",rowKey:{id:request.id},
          fields:{retirementReference:true,onchainReference:true},before,after,dependencyGroup:"RETIREMENT_REQUEST:"+request.id});
        return created;
      })();
      res.status(201).json({transaction:envelope(op,data),message:"Delegated burn prepared. The holder's approval and Master Admin's role delegation are required."});
    }catch(e){res.status(400).json({message:e.message});}
  });

  app.get("/api/blockchain/retirement-intents/:requestId",requireAuth,async(req,res)=>{
    try{
      const request=db.prepare("SELECT * FROM retirement_requests WHERE id=? AND userId=?").get(Number(req.params.requestId),req.user.id);
      if(!request)return res.status(404).json({message:"Retirement request not found."});
      if(request.status!=="Approved"||request.blockchainStatus!=="AWAITING_HOLDER_TRANSACTION")return res.status(409).json({message:"Request is not approved for on-chain retirement."});
      const holder=walletFor(req.user.id);if(!holder)throw new Error("Link and verify the holder wallet first.");
      const ready=await chain.assertReady(),token=db.prepare("SELECT onchainTokenId,projectId FROM carbon_credits WHERE tokenId=?").get(request.tokenId);
      if(!token)throw new Error("Credit batch is not linked to the blockchain.");
      const onchainId=token.onchainTokenId||String(token.projectId),quantity=positiveInteger(request.credits,"Retirement quantity");
      const balance=await ready.contract.balanceOf(holder.address,BigInt(onchainId));
      if(balance<BigInt(quantity))throw new Error("The linked wallet does not hold enough on-chain credits.");
      const reference=request.onchainReference||("0x"+crypto.randomBytes(32).toString("hex"));
      const humanReference=request.retirementReference||("RET-CHAIN-"+request.id);
      const data=chain.encodeRetirement(onchainId,quantity,reference);
      const op=db.transaction(()=>{
        const created=saveOp("RETIREMENT",req.user.id,holder.address,{requestId:request.id,holderAddress:holder.address,onchainTokenId:onchainId,onchainReference:reference,humanReference,data},request.projectId,request.tokenId,quantity);
        journalOperationIntent(created,{chainId:ready.chainId,contractAddress:ready.cfg.contractAddress});
        const before=db.prepare("SELECT * FROM retirement_requests WHERE id=?").get(request.id);
        db.prepare("UPDATE retirement_requests SET retirementReference=?,onchainReference=? WHERE id=?").run(humanReference,reference,request.id);
        const after=db.prepare("SELECT * FROM retirement_requests WHERE id=?").get(request.id);
        operationJournal.recordEffect(db,created,{phase:"INTENT",tableName:"retirement_requests",rowKey:{id:request.id},
          fields:{retirementReference:true,onchainReference:true},before,after,dependencyGroup:"RETIREMENT_REQUEST:"+request.id});
        return created;
      })();
      res.json({transaction:envelope(op,data),retirementReference:humanReference,message:"Submit this burn transaction from the holder wallet. Portfolio balances change only after receipt verification."});
    }catch(e){res.status(400).json({message:e.message});}
  });

  app.get("/api/blockchain/operations",requireAuth,(req,res)=>{
    const wallet=walletFor(req.user.id);
    const rows=db.prepare("SELECT * FROM blockchain_operations WHERE status IN ('PENDING','SUBMITTED') AND (requestedBy=? OR walletAddress=?) ORDER BY id DESC LIMIT 50").all(req.user.id,wallet?.address||"");
    res.json({operations:rows.map(op=>({id:op.id,operationType:op.operationType,status:op.status,txHash:op.txHash,createdAt:op.createdAt,transaction:envelope(op,payloadFor(op).data)}))});
  });

  app.get("/api/blockchain/operations/:id",requireAuth,(req,res)=>{
    const op=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(Number(req.params.id));
    if(!op)return res.status(404).json({message:"Operation not found."});
    const p=payloadFor(op),wallet=walletFor(req.user.id);
    const allowed=op.requestedBy===req.user.id||(wallet&&wallet.address.toLowerCase()===op.walletAddress.toLowerCase())||p.sellerId===req.user.id||p.targetId===req.user.id||req.user.role==="master_admin";
    if(!allowed)return res.status(403).json({message:"You cannot view this operation."});
    res.json({operation:{id:op.id,type:op.operationType,status:op.status,txHash:op.txHash,payload:p,errorMessage:op.errorMessage,transaction:p.data?envelope(op,p.data):null}});
  });

  app.post("/api/blockchain/operations/:id/submitted",requireAuth,async(req,res)=>{
    try{
      const op=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(Number(req.params.id));
      if(!op)return res.status(404).json({message:"Operation not found."});
      const p=payloadFor(op),wallet=walletFor(req.user.id);
      const allowed=op.requestedBy===req.user.id||(wallet&&wallet.address.toLowerCase()===op.walletAddress.toLowerCase())||p.sellerId===req.user.id||req.user.role==="master_admin";
      if(!allowed)return res.status(403).json({message:"You cannot submit this operation."});
      const txHash=String(req.body.txHash||"");
      if(op.status==="SUBMITTED"&&op.txHash===txHash)return res.json({message:"Transaction hash already recorded.",txHash});
      if(op.status!=="PENDING")return res.status(409).json({message:"Operation is not awaiting transaction submission."});
      const ready=await chain.assertReady(),tx=await ready.provider.getTransaction(txHash);
      if(!tx||tx.from.toLowerCase()!==op.walletAddress.toLowerCase()||tx.to?.toLowerCase()!==ready.cfg.contractAddress.toLowerCase())throw new Error("Submitted transaction sender or contract does not match this operation.");
      if(p.data&&tx.data.toLowerCase()!==p.data.toLowerCase())throw new Error("Submitted transaction calldata does not match the prepared operation.");
      if(["PROJECT_REGISTRATION","PROJECT_VERIFICATION","ISSUANCE_CAP","ROLE_UPDATE","PLATFORM_CONTROL","APPROVAL","ISSUANCE","MARKET_TRANSFER","RETIREMENT"].includes(op.operationType)){
        db.transaction(()=>{
          const before=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          const changed=db.prepare("UPDATE blockchain_operations SET status='SUBMITTED',txHash=?,chainId=?,updatedAt=CURRENT_TIMESTAMP WHERE id=? AND status='PENDING'").run(txHash,ready.chainId,op.id);
          if(changed.changes!==1)throw new Error("Operation state changed before submission could be journaled.");
          const after=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          operationJournal.recordEffect(db,op,{
            phase:"SUBMISSION",tableName:"blockchain_operations",rowKey:{id:op.id},
            fields:{status:true,txHash:true,chainId:true,updatedAt:true},before,after,
            metadata:{chainId:ready.chainId,contractAddress:ready.cfg.contractAddress,txHash}
          });
        })();
      }else{
        db.prepare("UPDATE blockchain_operations SET status='SUBMITTED',txHash=?,chainId=?,updatedAt=CURRENT_TIMESTAMP WHERE id=? AND status='PENDING'").run(txHash,ready.chainId,op.id);
      }
      res.json({message:"Transaction hash recorded. Waiting for chain confirmation.",txHash});
    }catch(e){res.status(400).json({message:e.message||"Could not record submitted transaction."});}
  });

  app.post("/api/blockchain/operations/:id/confirm",requireAuth,async(req,res)=>{
    try{
      const op=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(Number(req.params.id));
      if(!op)return res.status(404).json({message:"Operation not found."});
      if(op.status==="CONFIRMED")return res.status(409).json({message:"Operation is already confirmed."});
      if(op.status==="REORG_REVIEW_REQUIRED")return res.status(409).json({message:"This operation was affected by a detected chain reorganization and is quarantined. Do not resubmit or reconfirm it until its application effects have been manually reconciled."});
      const p=payloadFor(op),wallet=walletFor(req.user.id);
      const allowed=op.requestedBy===req.user.id||(wallet&&wallet.address.toLowerCase()===op.walletAddress.toLowerCase())||p.sellerId===req.user.id||req.user.role==="master_admin";
      if(!allowed)return res.status(403).json({message:"You cannot confirm this operation."});
      const txHash=String(req.body.txHash||"");
      if(op.txHash&&op.txHash!==txHash)throw new Error("Transaction hash differs from the hash previously submitted for this operation.");
      const verified=await chain.verifyTransactionReceipt(txHash),ready=await chain.assertReady();
      const tx=await ready.provider.getTransaction(txHash);
      // Bind every receipt outcome, including reverted transactions, to the
      // exact authorized sender and CarbonChain contract before mutating state.
      if(!tx||!tx.from||tx.from.toLowerCase()!==op.walletAddress.toLowerCase())throw new Error("Transaction sender does not match the authorized wallet.");
      if(!tx.to||tx.to.toLowerCase()!==ready.cfg.contractAddress.toLowerCase())throw new Error("Transaction destination does not match the configured CarbonChain contract.");
      if(p.data&&tx.data.toLowerCase()!==p.data.toLowerCase())throw new Error("Transaction calldata does not match the prepared operation.");
      if(!verified.receipt||String(verified.receipt.hash||verified.receipt.transactionHash||"").toLowerCase()!==txHash.toLowerCase())throw new Error("Transaction receipt does not match the submitted transaction hash.");
      if(!verified.success){
        if(["PROJECT_REGISTRATION","PROJECT_VERIFICATION","ISSUANCE_CAP","ROLE_UPDATE","PLATFORM_CONTROL","APPROVAL","ISSUANCE","MARKET_TRANSFER","RETIREMENT"].includes(op.operationType)){
          db.transaction(()=>{
            const beforeOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
            db.prepare("UPDATE blockchain_operations SET status='FAILED',txHash=?,chainId=?,blockNumber=?,errorMessage='Transaction reverted on-chain',updatedAt=CURRENT_TIMESTAMP WHERE id=?")
              .run(txHash,verified.chainId,verified.receipt.blockNumber,op.id);
            const afterOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
            operationJournal.recordEffect(db,op,{
              phase:"FAILURE",tableName:"blockchain_operations",rowKey:{id:op.id},
              fields:{status:true,txHash:true,chainId:true,blockNumber:true,errorMessage:true,updatedAt:true},
              before:beforeOp,after:afterOp,metadata:{chainId:verified.chainId,contractAddress:verified.contractAddress,txHash,blockNumber:verified.receipt.blockNumber}
            });
            if(op.operationType==="PROJECT_REGISTRATION"){
              const before=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
              db.prepare("UPDATE projects SET blockchainRegistrationStatus='FAILED' WHERE id=? AND blockchainRegistrationStatus='PENDING'").run(p.projectId);
              const after=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
              if(before.blockchainRegistrationStatus!==after.blockchainRegistrationStatus)operationJournal.recordEffect(db,op,{
                phase:"FAILURE",tableName:"projects",rowKey:{id:p.projectId},
                fields:{blockchainRegistrationStatus:true},before,after,dependencyGroup:"PROJECT:"+p.projectId
              });
            }
            if(op.operationType==="PROJECT_VERIFICATION"){
              const before=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
              db.prepare("UPDATE projects SET blockchainVerificationStatus='FAILED' WHERE id=? AND blockchainVerificationStatus='PENDING'").run(p.projectId);
              const after=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
              if(before.blockchainVerificationStatus!==after.blockchainVerificationStatus)operationJournal.recordEffect(db,op,{
                phase:"FAILURE",tableName:"projects",rowKey:{id:p.projectId},
                fields:{blockchainVerificationStatus:true},before,after,dependencyGroup:"PROJECT:"+p.projectId
              });
            }
            operationJournal.setReceiptMetadata(db,op.id,{chainId:verified.chainId,contractAddress:verified.contractAddress,txHash,blockNumber:verified.receipt.blockNumber,logIndex:null},"APPLIED");
          })();
        }else{
          db.transaction(()=>{
            db.prepare("UPDATE blockchain_operations SET status='FAILED',txHash=?,chainId=?,blockNumber=?,errorMessage='Transaction reverted on-chain',updatedAt=CURRENT_TIMESTAMP WHERE id=?")
              .run(txHash,verified.chainId,verified.receipt.blockNumber,op.id);
          })();
        }
        return res.status(409).json({message:"The transaction was confirmed as reverted. No project lifecycle or credit balance changes were applied.",txHash,blockNumber:verified.receipt.blockNumber});
      }
      const updateOp=(ev)=>db.prepare("UPDATE blockchain_operations SET status='CONFIRMED',txHash=?,chainId=?,blockNumber=?,logIndex=?,updatedAt=CURRENT_TIMESTAMP WHERE id=?").run(txHash,verified.chainId,verified.receipt.blockNumber,ev.logIndex,op.id);
      db.transaction(()=>{
        if(op.operationType==="PROJECT_REGISTRATION"){
          const ev=event(verified,"ProjectRegistered",a=>
            a.projectRef.toLowerCase()===p.projectRef.toLowerCase()&&
            a.metadataURI===p.metadataURI&&
            a.registrar.toLowerCase()===op.walletAddress.toLowerCase()
          );
          if(!ev)throw new Error("Expected ProjectRegistered event with the prepared project reference and registrar was not found.");
          const project=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
          if(!project||project.blockchainProjectRef?.toLowerCase()!==p.projectRef.toLowerCase())throw new Error("Project reference changed after registration was prepared.");
          const before=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
          db.prepare("UPDATE projects SET blockchainRegistrationStatus='CONFIRMED',blockchainRegistrationTxHash=?,blockchainRegistrationBlockNumber=?,blockchainRegistrationLogIndex=?,blockchainTokenId=?,blockchainChainId=?,blockchainContractAddress=? WHERE id=?")
            .run(txHash,verified.receipt.blockNumber,ev.logIndex,String(ev.args.tokenId),verified.chainId,verified.contractAddress,p.projectId);
          const after=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
          operationJournal.recordEffect(db,op,{
            phase:"CONFIRMATION",tableName:"projects",rowKey:{id:p.projectId},
            fields:{blockchainRegistrationStatus:true,blockchainRegistrationTxHash:true,blockchainRegistrationBlockNumber:true,blockchainRegistrationLogIndex:true,blockchainTokenId:true,blockchainChainId:true,blockchainContractAddress:true},
            before,after,dependencyGroup:"PROJECT:"+p.projectId
          });
          const beforeOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          updateOp(ev);
          const afterOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          operationJournal.recordEffect(db,op,{
            phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:op.id},
            fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},
            before:beforeOp,after:afterOp
          });
          operationJournal.setReceiptMetadata(db,op.id,{chainId:verified.chainId,contractAddress:verified.contractAddress,txHash,blockNumber:verified.receipt.blockNumber,logIndex:ev.logIndex},"APPLIED");
        }else if(op.operationType==="ISSUANCE_CAP"){
          const ev=event(verified,"ProjectIssuanceCapSet",a=>a.tokenId===BigInt(p.onchainTokenId)&&a.cap===BigInt(p.cap)&&a.changedBy.toLowerCase()===op.walletAddress.toLowerCase());
          if(!ev)throw new Error("Expected ProjectIssuanceCapSet event with the approved cap and Master Admin was not found.");
          const beforeOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          updateOp(ev);
          const afterOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          operationJournal.recordEffect(db,op,{
            phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:op.id},
            fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},
            before:beforeOp,after:afterOp,
            metadata:{chainId:verified.chainId,contractAddress:verified.contractAddress,txHash,blockNumber:verified.receipt.blockNumber,logIndex:ev.logIndex}
          });
          operationJournal.setReceiptMetadata(db,op.id,{chainId:verified.chainId,contractAddress:verified.contractAddress,txHash,blockNumber:verified.receipt.blockNumber,logIndex:ev.logIndex},"APPLIED");
        }else if(op.operationType==="PROJECT_VERIFICATION"){
          const ev=event(verified,"ProjectVerificationRecorded",a=>
            a.projectRef.toLowerCase()===p.projectRef.toLowerCase()&&
            a.tokenId===BigInt(p.onchainTokenId)&&
            a.verificationHash.toLowerCase()===p.verificationHash.toLowerCase()&&
            a.verifier.toLowerCase()===op.walletAddress.toLowerCase()
          );
          if(!ev)throw new Error("Expected ProjectVerificationRecorded event with the prepared digest and reviewer was not found.");
          const project=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
          if(!project||project.status!=="Pending Verification"||project.blockchainRegistrationStatus!=="CONFIRMED"||project.oracleAssessmentStatus!=="READY_FOR_HUMAN_REVIEW"||project.blockchainProjectRef?.toLowerCase()!==p.projectRef.toLowerCase())throw new Error("Project is no longer eligible for confirmation as Verified.");
          const before=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
          db.prepare("UPDATE projects SET status='Verified',blockchainVerificationStatus='CONFIRMED',blockchainVerificationHash=?,blockchainVerificationTxHash=?,blockchainVerificationBlockNumber=?,blockchainVerificationLogIndex=?,blockchainChainId=?,blockchainContractAddress=? WHERE id=?")
            .run(p.verificationHash,txHash,verified.receipt.blockNumber,ev.logIndex,verified.chainId,verified.contractAddress,p.projectId);
          const after=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
          operationJournal.recordEffect(db,op,{
            phase:"CONFIRMATION",tableName:"projects",rowKey:{id:p.projectId},
            fields:{status:true,blockchainVerificationStatus:true,blockchainVerificationHash:true,blockchainVerificationTxHash:true,blockchainVerificationBlockNumber:true,blockchainVerificationLogIndex:true,blockchainChainId:true,blockchainContractAddress:true},
            before,after,dependencyGroup:"PROJECT:"+p.projectId
          });
          const beforeOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          updateOp(ev);
          const afterOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          operationJournal.recordEffect(db,op,{
            phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:op.id},
            fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},
            before:beforeOp,after:afterOp
          });
          operationJournal.setReceiptMetadata(db,op.id,{chainId:verified.chainId,contractAddress:verified.contractAddress,txHash,blockNumber:verified.receipt.blockNumber,logIndex:ev.logIndex},"APPLIED");
        }else if(op.operationType==="APPROVAL"){
          const ev=event(verified,"ApprovalForAll",a=>a.account.toLowerCase()===p.holderAddress.toLowerCase()&&a.operator.toLowerCase()===p.operatorAddress.toLowerCase()&&a.approved===p.approved);
          if(!ev)throw new Error("Expected ApprovalForAll event not found.");
          const beforeOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);updateOp(ev);
          const afterOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:op.id},fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},before:beforeOp,after:afterOp});
          operationJournal.setReceiptMetadata(db,op.id,{chainId:verified.chainId,contractAddress:verified.contractAddress,txHash,blockNumber:verified.receipt.blockNumber,logIndex:ev.logIndex},"APPLIED");
        }else if(op.operationType==="ROLE_UPDATE"){
          const ev=event(verified,"OperationalRoleUpdated",a=>a.account.toLowerCase()===p.targetAddress.toLowerCase()&&a.role.toLowerCase()===chain.ROLE_HASHES[p.role].toLowerCase()&&a.enabled===p.enabled&&a.changedBy.toLowerCase()===op.walletAddress.toLowerCase());
          if(!ev)throw new Error("Expected OperationalRoleUpdated event not found.");
          const beforeOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);updateOp(ev);
          const afterOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:op.id},fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},before:beforeOp,after:afterOp});
          operationJournal.setReceiptMetadata(db,op.id,{chainId:verified.chainId,contractAddress:verified.contractAddress,txHash,blockNumber:verified.receipt.blockNumber,logIndex:ev.logIndex},"APPLIED");
        }else if(op.operationType==="PLATFORM_CONTROL"){
          const expectedPaused=p.action==="pause";
          const ev=event(verified,"PlatformPauseChanged",a=>a.paused===expectedPaused&&a.changedBy.toLowerCase()===op.walletAddress.toLowerCase());
          if(!ev)throw new Error("Expected PlatformPauseChanged event for the prepared Master Admin action was not found.");
          const beforeOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);updateOp(ev);
          const afterOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:op.id},fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},before:beforeOp,after:afterOp});
          operationJournal.setReceiptMetadata(db,op.id,{chainId:verified.chainId,contractAddress:verified.contractAddress,txHash,blockNumber:verified.receipt.blockNumber,logIndex:ev.logIndex},"APPLIED");
        }else if(op.operationType==="ISSUANCE"){
          const ev=event(verified,"CreditsIssued",a=>a.recipient.toLowerCase()===p.recipient.toLowerCase()&&a.tokenId===BigInt(p.onchainTokenId)&&a.amount===BigInt(p.credits)&&a.issuedBy.toLowerCase()===op.walletAddress.toLowerCase());
          if(!ev)throw new Error("Expected CreditsIssued event not found.");
          if(db.prepare("SELECT id FROM carbon_credits WHERE tokenId=? OR onchainTokenId=?").get(p.tokenId,p.onchainTokenId))throw new Error("This project already has a credit batch.");
          const creditInsert=db.prepare("INSERT INTO carbon_credits (projectId,tokenId,totalCredits,availableCredits,pricePerCredit,status,onchainTokenId,chainId,contractAddress,issuanceTxHash) VALUES (?,?,?,?,?,'Available',?,?,?,?)").run(p.projectId,p.tokenId,p.credits,p.credits,p.price,p.onchainTokenId,verified.chainId,verified.contractAddress,txHash);
          const creditRow=db.prepare("SELECT * FROM carbon_credits WHERE id=?").get(creditInsert.lastInsertRowid);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"carbon_credits",rowKey:{id:creditRow.id},fields:{projectId:true,tokenId:true,totalCredits:true,availableCredits:true,pricePerCredit:true,status:true,onchainTokenId:true,chainId:true,contractAddress:true,issuanceTxHash:true},before:null,after:creditRow,effectKind:"INSERT",dependencyGroup:"TOKEN:"+op.tokenId});
          const priceInsert=db.prepare("INSERT INTO credit_price_history (tokenId,oldPrice,newPrice,changedBy,reason) VALUES (?,?,?,?,?)").run(p.tokenId,0,p.price,op.requestedBy,"Initial price after confirmed on-chain issuance");
          const priceRow=db.prepare("SELECT * FROM credit_price_history WHERE id=?").get(priceInsert.lastInsertRowid);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"credit_price_history",rowKey:{id:priceRow.id},fields:{tokenId:true,oldPrice:true,newPrice:true,changedBy:true,reason:true},before:null,after:priceRow,effectKind:"INSERT",dependencyGroup:"PRICE:"+op.tokenId});
          const portfolioInsert=db.prepare("INSERT INTO portfolio (userId,tokenId,creditsOwned,totalSpent) VALUES (?,?,?,0)").run(p.sellerId,p.tokenId,p.credits);
          const portfolioRow=db.prepare("SELECT * FROM portfolio WHERE id=?").get(portfolioInsert.lastInsertRowid);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"portfolio",rowKey:{id:portfolioRow.id},fields:{userId:true,tokenId:true,creditsOwned:true,totalSpent:true},before:null,after:portfolioRow,effectKind:"INSERT",dependencyGroup:"PORTFOLIO:"+p.sellerId+":"+op.tokenId});
          const beforeProject=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
          db.prepare("UPDATE projects SET status='Tokenized',tokenizedCredits=? WHERE id=?").run(p.credits,p.projectId);
          const afterProject=db.prepare("SELECT * FROM projects WHERE id=?").get(p.projectId);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"projects",rowKey:{id:p.projectId},fields:{status:true,tokenizedCredits:true},before:beforeProject,after:afterProject,dependencyGroup:"PROJECT:"+p.projectId});
          const beforeOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);updateOp(ev);
          const afterOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:op.id},fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},before:beforeOp,after:afterOp});
          operationJournal.setReceiptMetadata(db,op.id,{chainId:verified.chainId,contractAddress:verified.contractAddress,txHash,blockNumber:verified.receipt.blockNumber,logIndex:ev.logIndex},"APPLIED");
        }else if(op.operationType==="MARKET_TRANSFER"){
          const ev=event(verified,"TransferSingle",a=>a.from.toLowerCase()===p.sellerAddress.toLowerCase()&&a.to.toLowerCase()===p.buyerAddress.toLowerCase()&&a.id===BigInt(p.onchainTokenId)&&a.value===BigInt(op.quantity));
          if(!ev)throw new Error("Expected ERC-1155 TransferSingle event not found.");
          const tokenDependency="TOKEN:"+op.tokenId;
          const sellerDependency="PORTFOLIO:"+p.sellerId+":"+op.tokenId;
          const buyerDependency="PORTFOLIO:"+p.buyerId+":"+op.tokenId;
          const seller=db.prepare("SELECT * FROM portfolio WHERE userId=? AND tokenId=?").get(p.sellerId,op.tokenId);
          if(!seller||Number(seller.creditsOwned)<Number(op.quantity))throw new Error("Seller database balance is insufficient.");
          const sellerBefore=seller;
          db.prepare("UPDATE portfolio SET creditsOwned=creditsOwned-? WHERE id=?").run(op.quantity,seller.id);
          const sellerAfterUpdate=db.prepare("SELECT * FROM portfolio WHERE id=?").get(seller.id);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"portfolio",rowKey:{id:seller.id},
            fields:{creditsOwned:true},before:sellerBefore,after:sellerAfterUpdate,dependencyGroup:sellerDependency});
          if(Number(sellerAfterUpdate.creditsOwned)<=0){
            db.prepare("DELETE FROM portfolio WHERE id=? AND creditsOwned<=0").run(seller.id);
            operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"portfolio",rowKey:{id:seller.id},
              fields:{id:true,userId:true,tokenId:true,creditsOwned:true,totalSpent:true},
              before:sellerAfterUpdate,after:null,effectKind:"DELETE",dependencyGroup:sellerDependency});
          }
          const buyer=db.prepare("SELECT * FROM portfolio WHERE userId=? AND tokenId=?").get(p.buyerId,op.tokenId);
          const total=Number(op.quantity)*Number(p.price);
          if(buyer){
            db.prepare("UPDATE portfolio SET creditsOwned=creditsOwned+? WHERE id=?").run(op.quantity,buyer.id);
            const buyerAfter=db.prepare("SELECT * FROM portfolio WHERE id=?").get(buyer.id);
            operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"portfolio",rowKey:{id:buyer.id},
              fields:{creditsOwned:true},before:buyer,after:buyerAfter,dependencyGroup:buyerDependency});
          }else{
            const buyerId=db.prepare("INSERT INTO portfolio (userId,tokenId,creditsOwned,totalSpent) VALUES (?,?,?,?)")
              .run(p.buyerId,op.tokenId,op.quantity,total).lastInsertRowid;
            const buyerAfter=db.prepare("SELECT * FROM portfolio WHERE id=?").get(buyerId);
            operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"portfolio",rowKey:{id:buyerId},
              fields:{id:true,userId:true,tokenId:true,creditsOwned:true,totalSpent:true},
              before:null,after:buyerAfter,effectKind:"INSERT",dependencyGroup:buyerDependency});
          }
          const creditBefore=db.prepare("SELECT * FROM carbon_credits WHERE tokenId=?").get(op.tokenId);
          if(!creditBefore)throw new Error("Credit batch disappeared before marketplace reconciliation.");
          const avail=db.prepare("UPDATE carbon_credits SET availableCredits=availableCredits-? WHERE tokenId=? AND availableCredits>=?")
            .run(op.quantity,op.tokenId,op.quantity);
          if(avail.changes!==1)throw new Error("Marketplace availability changed before reconciliation.");
          const creditAfter=db.prepare("SELECT * FROM carbon_credits WHERE tokenId=?").get(op.tokenId);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"carbon_credits",rowKey:{id:creditBefore.id},
            fields:{availableCredits:true},before:creditBefore,after:creditAfter,dependencyGroup:tokenDependency});
          const sellTradeId=db.prepare("INSERT INTO trades (userId,tokenId,credits,pricePerCredit,totalAmount,estimatedValue,type,paymentStatus,txHash,chainId) VALUES (?,?,?,?,0,?,'SELL','NOT_SETTLED',?,?)")
            .run(p.sellerId,op.tokenId,op.quantity,p.price,total,txHash,verified.chainId).lastInsertRowid;
          const sellTrade=db.prepare("SELECT * FROM trades WHERE id=?").get(sellTradeId);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"trades",rowKey:{id:sellTradeId},
            fields:{id:true,userId:true,tokenId:true,credits:true,pricePerCredit:true,totalAmount:true,estimatedValue:true,type:true,paymentStatus:true,txHash:true,chainId:true},
            before:null,after:sellTrade,effectKind:"INSERT",dependencyGroup:"TRADE:"+txHash});
          const buyTradeId=db.prepare("INSERT INTO trades (userId,tokenId,credits,pricePerCredit,totalAmount,estimatedValue,type,paymentStatus,txHash,chainId) VALUES (?,?,?,?,0,?,'BUY','NOT_SETTLED',?,?)")
            .run(p.buyerId,op.tokenId,op.quantity,p.price,total,txHash,verified.chainId).lastInsertRowid;
          const buyTrade=db.prepare("SELECT * FROM trades WHERE id=?").get(buyTradeId);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"trades",rowKey:{id:buyTradeId},
            fields:{id:true,userId:true,tokenId:true,credits:true,pricePerCredit:true,totalAmount:true,estimatedValue:true,type:true,paymentStatus:true,txHash:true,chainId:true},
            before:null,after:buyTrade,effectKind:"INSERT",dependencyGroup:"TRADE:"+txHash});
          const beforeOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          updateOp(ev);
          const afterOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:op.id},
            fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},
            before:beforeOp,after:afterOp});
          operationJournal.setReceiptMetadata(db,op.id,{chainId:verified.chainId,contractAddress:verified.contractAddress,
            txHash,blockNumber:verified.receipt.blockNumber,logIndex:ev.logIndex},"APPLIED");
        }else if(op.operationType==="RETIREMENT"){
          const ev=event(verified,"CreditsRetired",a=>a.holder.toLowerCase()===p.holderAddress.toLowerCase()&&a.tokenId===BigInt(p.onchainTokenId)&&a.amount===BigInt(op.quantity)&&a.retirementRef.toLowerCase()===p.onchainReference.toLowerCase()&&a.retiredBy.toLowerCase()===op.walletAddress.toLowerCase());
          if(!ev)throw new Error("Expected CreditsRetired event not found.");
          const request=db.prepare("SELECT * FROM retirement_requests WHERE id=?").get(p.requestId);
          if(!request||request.blockchainStatus!=="AWAITING_HOLDER_TRANSACTION")throw new Error("Retirement request is no longer awaiting an on-chain transaction.");
          const dependency="RETIREMENT_REQUEST:"+request.id;
          const portfolioDependency="PORTFOLIO:"+request.userId+":"+request.tokenId;
          const holding=db.prepare("SELECT * FROM portfolio WHERE userId=? AND tokenId=?").get(request.userId,request.tokenId);
          if(!holding||Number(holding.creditsOwned)<Number(request.credits))throw new Error("Portfolio balance is insufficient.");
          db.prepare("UPDATE portfolio SET creditsOwned=creditsOwned-? WHERE id=?").run(request.credits,holding.id);
          const holdingAfterUpdate=db.prepare("SELECT * FROM portfolio WHERE id=?").get(holding.id);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"portfolio",rowKey:{id:holding.id},
            fields:{creditsOwned:true},before:holding,after:holdingAfterUpdate,dependencyGroup:portfolioDependency});
          if(Number(holdingAfterUpdate.creditsOwned)<=0){
            db.prepare("DELETE FROM portfolio WHERE id=? AND creditsOwned<=0").run(holding.id);
            operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"portfolio",rowKey:{id:holding.id},
              fields:{id:true,userId:true,tokenId:true,creditsOwned:true,totalSpent:true},
              before:holdingAfterUpdate,after:null,effectKind:"DELETE",dependencyGroup:portfolioDependency});
          }
          const retirementId=db.prepare("INSERT INTO retirements (projectId,userId,tokenId,credits,amount,reason,retirementReference,retiredAt,onchainReference,txHash,chainId,blockNumber,logIndex,contractAddress) VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP,?,?,?,?,?,?)")
            .run(request.projectId,request.userId,request.tokenId,request.credits,request.credits,request.reason,p.humanReference,p.onchainReference,txHash,verified.chainId,verified.receipt.blockNumber,ev.logIndex,verified.contractAddress).lastInsertRowid;
          const retirement=db.prepare("SELECT * FROM retirements WHERE id=?").get(retirementId);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"retirements",rowKey:{id:retirementId},
            fields:{id:true,projectId:true,userId:true,tokenId:true,credits:true,amount:true,reason:true,retirementReference:true,
              retiredAt:true,onchainReference:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,contractAddress:true},
            before:null,after:retirement,effectKind:"INSERT",dependencyGroup:dependency});
          const projectBefore=db.prepare("SELECT * FROM projects WHERE id=?").get(request.projectId);
          if(!projectBefore)throw new Error("Retirement project no longer exists.");
          db.prepare("UPDATE projects SET retiredCredits=retiredCredits+? WHERE id=?").run(request.credits,request.projectId);
          const totals=db.prepare("SELECT issuedCredits,retiredCredits FROM projects WHERE id=?").get(request.projectId);
          if(Number(totals.issuedCredits)>0&&Number(totals.retiredCredits)>=Number(totals.issuedCredits)){
            db.prepare("UPDATE projects SET status='Retired' WHERE id=?").run(request.projectId);
          }
          const projectAfter=db.prepare("SELECT * FROM projects WHERE id=?").get(request.projectId);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"projects",rowKey:{id:request.projectId},
            fields:{retiredCredits:true,status:true},before:projectBefore,after:projectAfter,dependencyGroup:"PROJECT:"+request.projectId});
          const requestBefore=db.prepare("SELECT * FROM retirement_requests WHERE id=?").get(request.id);
          db.prepare("UPDATE retirement_requests SET status='Completed',blockchainStatus='CONFIRMED',retirementTxHash=?,retirementChainId=?,retirementBlockNumber=? WHERE id=?")
            .run(txHash,verified.chainId,verified.receipt.blockNumber,request.id);
          const requestAfter=db.prepare("SELECT * FROM retirement_requests WHERE id=?").get(request.id);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"retirement_requests",rowKey:{id:request.id},
            fields:{status:true,blockchainStatus:true,retirementTxHash:true,retirementChainId:true,retirementBlockNumber:true},
            before:requestBefore,after:requestAfter,dependencyGroup:dependency});
          const beforeOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          updateOp(ev);
          const afterOp=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(op.id);
          operationJournal.recordEffect(db,op,{phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:op.id},
            fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},
            before:beforeOp,after:afterOp});
          operationJournal.setReceiptMetadata(db,op.id,{chainId:verified.chainId,contractAddress:verified.contractAddress,
            txHash,blockNumber:verified.receipt.blockNumber,logIndex:ev.logIndex},"APPLIED");
        }else throw new Error("This operation type is not supported by the confirmation endpoint.");
      })();
      res.json({message:"Receipt verified and database reconciled.",txHash,chainId:verified.chainId,blockNumber:verified.receipt.blockNumber});
    }catch(e){res.status(400).json({message:e.message||"Transaction reconciliation failed."});}
  });
}

module.exports = { mountBlockchainRoutes };
