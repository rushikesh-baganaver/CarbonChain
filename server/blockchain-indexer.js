const path = require("node:path");
const Database = require("better-sqlite3");
const chain = require("./blockchain");
const operationJournal = require("./blockchain-operation-journal");

const CHUNK_SIZE = 1000;
const ZERO = "0x0000000000000000000000000000000000000000";

function ensureSchema(db) {
  db.exec("CREATE TABLE IF NOT EXISTS blockchain_indexer_state (chainId INTEGER NOT NULL, contractAddress TEXT NOT NULL, lastBlock INTEGER NOT NULL DEFAULT 0, updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(chainId,contractAddress));" +
    "CREATE TABLE IF NOT EXISTS blockchain_indexer_blocks (chainId INTEGER NOT NULL, contractAddress TEXT NOT NULL, blockNumber INTEGER NOT NULL, blockHash TEXT NOT NULL, PRIMARY KEY(chainId,contractAddress,blockNumber));" +
    "CREATE TABLE IF NOT EXISTS blockchain_indexer_events (id INTEGER PRIMARY KEY AUTOINCREMENT, eventKey TEXT NOT NULL UNIQUE, chainId INTEGER NOT NULL, contractAddress TEXT NOT NULL, blockNumber INTEGER NOT NULL, blockHash TEXT NOT NULL, txHash TEXT NOT NULL, logIndex INTEGER NOT NULL, itemIndex INTEGER NOT NULL, eventName TEXT NOT NULL, tokenId TEXT NOT NULL, fromAddress TEXT NOT NULL, toAddress TEXT NOT NULL, amount TEXT NOT NULL, status TEXT NOT NULL, fromUserId INTEGER, toUserId INTEGER, createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);" +
    "CREATE INDEX IF NOT EXISTS idx_blockchain_indexer_events_block ON blockchain_indexer_events(chainId,contractAddress,blockNumber,logIndex);");
  operationJournal.ensureSchema(db);
}

function adjust(db, userId, tokenId, delta) {
  const row = db.prepare("SELECT id,creditsOwned FROM portfolio WHERE userId=? AND tokenId=?").get(userId, tokenId);
  if (!row) {
    if (delta < 0) throw new Error("Cannot debit a missing portfolio holding.");
    if (delta > 0) db.prepare("INSERT INTO portfolio(userId,tokenId,creditsOwned,totalSpent) VALUES(?,?,?,0)").run(userId,tokenId,delta);
    return;
  }
  const next = Number(row.creditsOwned) + delta;
  if (next < -1e-9) throw new Error("Portfolio balance would become negative.");
  if (next <= 1e-9) db.prepare("DELETE FROM portfolio WHERE id=?").run(row.id);
  else db.prepare("UPDATE portfolio SET creditsOwned=? WHERE id=?").run(next,row.id);
}

function applyTransfer(db, ctx, item) {
  const key = [ctx.chainId,ctx.contractAddress.toLowerCase(),item.txHash.toLowerCase(),item.logIndex,item.itemIndex].join(":");
  const existingEvent = db.prepare("SELECT id,status FROM blockchain_indexer_events WHERE eventKey=?").get(key);
  if (existingEvent && existingEvent.status !== "REORG_REVERSED") return "DUPLICATE";
  const managed = db.prepare("SELECT id,operationType,status FROM blockchain_operations WHERE lower(txHash)=lower(?) AND status IN ('CONFIRMED','REORG_REVIEW_REQUIRED','REORG_REVERSED') LIMIT 1").get(item.txHash);
  const token = db.prepare("SELECT tokenId FROM carbon_credits WHERE onchainTokenId=? AND chainId=? AND lower(contractAddress)=lower(?) LIMIT 1")
    .get(item.tokenId,ctx.chainId,ctx.contractAddress);
  let status = "REVIEW_REQUIRED", fromUserId = null, toUserId = null;
  if (managed && managed.status === "REORG_REVERSED") {
    // A transaction reappearing after a finalized recovery is a deep-reorg
    // incident. Do not silently re-apply its event or treat it as external.
    status = "REVIEW_REQUIRED";
    db.prepare("UPDATE blockchain_operations SET status='REORG_REVIEW_REQUIRED',errorMessage='Previously reversed transaction reappeared on the canonical chain; manual reconciliation required.' WHERE id=?")
      .run(managed.id);
    db.prepare("UPDATE blockchain_operation_journals SET state='QUARANTINED',updatedAt=CURRENT_TIMESTAMP WHERE operationId=? AND state='REVERSED'")
      .run(managed.id);
    db.prepare(`CREATE TABLE IF NOT EXISTS blockchain_reorg_incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,operationId INTEGER,operationType TEXT,
      chainId INTEGER NOT NULL,contractAddress TEXT NOT NULL,ancestorBlock INTEGER NOT NULL,
      txHash TEXT NOT NULL,blockNumber INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'REVIEW_REQUIRED',
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(chainId,contractAddress,txHash,blockNumber)
    )`).run();
    db.prepare("INSERT OR IGNORE INTO blockchain_reorg_incidents(operationId,operationType,chainId,contractAddress,ancestorBlock,txHash,blockNumber,status) VALUES(?,?,?,?,?,?,?,'REVIEW_REQUIRED')")
      .run(managed.id,managed.operationType,ctx.chainId,ctx.contractAddress,item.blockNumber > 0 ? item.blockNumber - 1 : 0,item.txHash,item.blockNumber);
  } else if (managed) status = managed.status === "REORG_REVIEW_REQUIRED" ? "REVIEW_REQUIRED" : "APP_MANAGED";
  else if (token && item.fromAddress.toLowerCase() !== ZERO && item.toAddress.toLowerCase() !== ZERO) {
    const from = db.prepare("SELECT userId FROM blockchain_wallets WHERE lower(address)=lower(?)").get(item.fromAddress);
    const to = db.prepare("SELECT userId FROM blockchain_wallets WHERE lower(address)=lower(?)").get(item.toAddress);
    const holding = from && db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=? AND tokenId=?").get(from.userId,token.tokenId);
    if (from && to && Number(from.userId)!==Number(to.userId) && holding && Number(holding.creditsOwned)+1e-9>=Number(item.amount)) {
      adjust(db,from.userId,token.tokenId,-Number(item.amount));
      adjust(db,to.userId,token.tokenId,Number(item.amount));
      fromUserId=from.userId; toUserId=to.userId; status="APPLIED";
    }
  }
  if (existingEvent) {
    db.prepare("UPDATE blockchain_indexer_events SET chainId=?,contractAddress=?,blockNumber=?,blockHash=?,txHash=?,logIndex=?,itemIndex=?,eventName=?,tokenId=?,fromAddress=?,toAddress=?,amount=?,status=?,fromUserId=?,toUserId=? WHERE id=?")
      .run(ctx.chainId,ctx.contractAddress,item.blockNumber,item.blockHash,item.txHash,item.logIndex,item.itemIndex,item.eventName,item.tokenId,item.fromAddress,item.toAddress,item.amount,status,fromUserId,toUserId,existingEvent.id);
  } else {
    db.prepare("INSERT INTO blockchain_indexer_events(eventKey,chainId,contractAddress,blockNumber,blockHash,txHash,logIndex,itemIndex,eventName,tokenId,fromAddress,toAddress,amount,status,fromUserId,toUserId) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(key,ctx.chainId,ctx.contractAddress,item.blockNumber,item.blockHash,item.txHash,item.logIndex,item.itemIndex,item.eventName,item.tokenId,item.fromAddress,item.toAddress,item.amount,status,fromUserId,toUserId);
  }
  return status;
}

async function quarantineReincludedOperations(db, provider, context) {
  db.prepare(`CREATE TABLE IF NOT EXISTS blockchain_reorg_incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,operationId INTEGER,operationType TEXT,
    chainId INTEGER NOT NULL,contractAddress TEXT NOT NULL,ancestorBlock INTEGER NOT NULL,
    txHash TEXT NOT NULL,blockNumber INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'REVIEW_REQUIRED',
    createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(chainId,contractAddress,txHash,blockNumber)
  )`).run();
  const incidentColumns = new Set(db.prepare("PRAGMA table_info(blockchain_reorg_incidents)").all().map(column => column.name));
  if (!incidentColumns.has("operationId")) db.exec("ALTER TABLE blockchain_reorg_incidents ADD COLUMN operationId INTEGER");
  if (!incidentColumns.has("operationType")) db.exec("ALTER TABLE blockchain_reorg_incidents ADD COLUMN operationType TEXT");
  const operations = db.prepare(`
    SELECT id,operationType,txHash,blockNumber FROM blockchain_operations
    WHERE status='REORG_REVERSED' AND chainId=?
      AND txHash IS NOT NULL AND txHash<>''
    ORDER BY blockNumber,id
  `).all(context.chainId);
  const changed = [];
  for (const operation of operations) {
    const receipt = await provider.getTransactionReceipt(operation.txHash);
    if (!receipt || !Number.isSafeInteger(Number(receipt.blockNumber))) continue;
    const transaction = await provider.getTransaction(operation.txHash);
    const destination = transaction?.to || receipt.to;
    if (!destination || destination.toLowerCase() !== context.contractAddress.toLowerCase()) continue;
    const canonicalBlock = await provider.getBlock(Number(receipt.blockNumber));
    if (!canonicalBlock || !receipt.blockHash ||
        canonicalBlock.hash.toLowerCase() !== receipt.blockHash.toLowerCase()) continue;

    const priorIncident = db.prepare(`
      SELECT ancestorBlock FROM blockchain_reorg_incidents
      WHERE chainId=? AND lower(contractAddress)=lower(?) AND lower(txHash)=lower(?)
      ORDER BY id DESC LIMIT 1
    `).get(context.chainId,context.contractAddress,operation.txHash);
    const ancestor = priorIncident ? Number(priorIncident.ancestorBlock) :
      Math.max(0, Number(operation.blockNumber || receipt.blockNumber) - 1);
    db.transaction(() => {
      db.prepare(`CREATE TABLE IF NOT EXISTS blockchain_reorg_incidents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,operationId INTEGER,operationType TEXT,
        chainId INTEGER NOT NULL,contractAddress TEXT NOT NULL,ancestorBlock INTEGER NOT NULL,
        txHash TEXT NOT NULL,blockNumber INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'REVIEW_REQUIRED',
        createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(chainId,contractAddress,txHash,blockNumber)
      )`).run();
      db.prepare("UPDATE blockchain_operations SET status='REORG_REVIEW_REQUIRED',errorMessage='Previously reversed transaction was re-included on the canonical chain; manual reconciliation is required.',updatedAt=CURRENT_TIMESTAMP WHERE id=? AND status='REORG_REVERSED'")
        .run(operation.id);
      db.prepare("UPDATE blockchain_operation_journals SET state='QUARANTINED',updatedAt=CURRENT_TIMESTAMP WHERE operationId=? AND state='REVERSED'")
        .run(operation.id);
      db.prepare(`INSERT OR IGNORE INTO blockchain_reorg_incidents
        (operationId,operationType,chainId,contractAddress,ancestorBlock,txHash,blockNumber,status)
        VALUES(?,?,?,?,?,?,?,'REVIEW_REQUIRED')`)
        .run(operation.id,operation.operationType,context.chainId,context.contractAddress,
          ancestor,operation.txHash,Number(receipt.blockNumber));
    })();
    changed.push({operationId:Number(operation.id),txHash:operation.txHash,blockNumber:Number(receipt.blockNumber)});
  }
  return changed;
}

function rollback(db, chainId, address, ancestor) {
  // Reorg detection must cover every confirmed CarbonChain operation, not only
  // operations that emitted ERC-1155 transfer logs. Registration, verification,
  // governance and control operations can also be removed by a reorganisation.
  const managedEvents = db.prepare(
    "SELECT id,txHash,blockNumber FROM blockchain_indexer_events WHERE chainId=? AND lower(contractAddress)=lower(?) AND blockNumber>? AND status IN ('APP_MANAGED','REORG_REVIEW_REQUIRED') ORDER BY blockNumber DESC,logIndex DESC,itemIndex DESC"
  ).all(chainId,address,ancestor);

  // Journal coordinates bind an operation to its exact contract. Legacy
  // operations without a journal are conservatively included by chain and
  // receipt block so they cannot remain falsely CONFIRMED after a reorg.
  const managedOperations = db.prepare(`
    SELECT DISTINCT o.id,o.operationType,o.txHash,
      COALESCE(j.blockNumber,o.blockNumber) AS blockNumber,
      j.contractAddress AS operationContractAddress
    FROM blockchain_operations o
    LEFT JOIN blockchain_operation_journals j ON j.operationId=o.id
    WHERE o.status IN ('CONFIRMED','FAILED','REORG_REVIEW_REQUIRED')
      AND (
        (o.chainId=? AND (o.blockNumber>? OR j.blockNumber>?))
        OR (j.chainId=? AND j.blockNumber>?)
        OR (o.chainId IS NULL AND o.blockNumber>?)
      )
    ORDER BY COALESCE(j.blockNumber,o.blockNumber) DESC,o.id DESC
  `).all(chainId,ancestor,ancestor,chainId,ancestor,ancestor);

  if (managedEvents.length || managedOperations.length) {
    const quarantine = db.transaction(() => {
      db.prepare(`CREATE TABLE IF NOT EXISTS blockchain_reorg_incidents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        operationId INTEGER,
        operationType TEXT,
        chainId INTEGER NOT NULL,
        contractAddress TEXT NOT NULL,
        ancestorBlock INTEGER NOT NULL,
        txHash TEXT NOT NULL,
        blockNumber INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'REVIEW_REQUIRED',
        createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(chainId,contractAddress,txHash,blockNumber)
      )`).run();
      const incidentColumns = new Set(db.prepare("PRAGMA table_info(blockchain_reorg_incidents)").all().map(column => column.name));
      if (!incidentColumns.has("operationId")) db.exec("ALTER TABLE blockchain_reorg_incidents ADD COLUMN operationId INTEGER");
      if (!incidentColumns.has("operationType")) db.exec("ALTER TABLE blockchain_reorg_incidents ADD COLUMN operationType TEXT");

      const insert = db.prepare(`
        INSERT OR IGNORE INTO blockchain_reorg_incidents
          (operationId,operationType,chainId,contractAddress,ancestorBlock,txHash,blockNumber)
        VALUES(?,?,?,?,?,?,?)
      `);
      const markEvent = db.prepare("UPDATE blockchain_indexer_events SET status='REORG_REVIEW_REQUIRED' WHERE id=?");
      const markOperationById = db.prepare(
        "UPDATE blockchain_operations SET status='REORG_REVIEW_REQUIRED',errorMessage='Canonical-chain reorganization detected; application effects require manual reconciliation.' WHERE id=? AND status IN ('CONFIRMED','FAILED','REORG_REVIEW_REQUIRED')"
      );
      const findOperation = db.prepare("SELECT id,operationType FROM blockchain_operations WHERE lower(txHash)=lower(?) LIMIT 1");

      for (const operation of managedOperations) {
        insert.run(operation.id,operation.operationType,chainId,operation.operationContractAddress || address,ancestor,operation.txHash,operation.blockNumber);
        markOperationById.run(operation.id);
      }
      for (const row of managedEvents) {
        const operation = findOperation.get(row.txHash);
        insert.run(operation?.id ?? null,operation?.operationType ?? null,chainId,address,ancestor,row.txHash,row.blockNumber);
        markEvent.run(row.id);
        if (operation) markOperationById.run(operation.id);
      }
    });
    quarantine();
    throw new Error("Reorganization includes app-managed or confirmed/reverted CarbonChain operations. Their application effects were quarantined for manual reconciliation; indexer cursor and block history were preserved.");
  }

  const rows=db.prepare("SELECT * FROM blockchain_indexer_events WHERE chainId=? AND lower(contractAddress)=lower(?) AND blockNumber>? AND status='APPLIED' ORDER BY blockNumber DESC,logIndex DESC,itemIndex DESC").all(chainId,address,ancestor);
  const tx=db.transaction(()=>{
    for(const row of rows){
      adjust(db,row.toUserId,row.tokenId,-Number(row.amount));
      adjust(db,row.fromUserId,row.tokenId,Number(row.amount));
    }
    db.prepare("DELETE FROM blockchain_indexer_events WHERE chainId=? AND lower(contractAddress)=lower(?) AND blockNumber>?").run(chainId,address,ancestor);
    db.prepare("DELETE FROM blockchain_indexer_blocks WHERE chainId=? AND lower(contractAddress)=lower(?) AND blockNumber>?").run(chainId,address,ancestor);
    db.prepare("UPDATE blockchain_indexer_state SET lastBlock=? WHERE chainId=? AND lower(contractAddress)=lower(?)").run(ancestor,chainId,address);
  });
  tx();
}

async function syncExternalEvents(db, options={}) {
  ensureSchema(db);
  const ready=await chain.assertReady(), provider=ready.provider;
  const address=ready.cfg.contractAddress, chainId=ready.chainId;
  const latest=await provider.getBlockNumber();
  const safeHead=latest-Number(options.confirmations||ready.cfg.confirmations||1)+1;
  if(safeHead<0)return {scannedTo:0,applied:0,reviewRequired:0,appManaged:0};
  const state=db.prepare("SELECT lastBlock FROM blockchain_indexer_state WHERE chainId=? AND contractAddress=?").get(chainId,address);
  let cursor=state?Number(state.lastBlock):Math.max(-1,Number(options.startBlock||0)-1);
  if(state && cursor>0){
    const saved=db.prepare("SELECT blockHash FROM blockchain_indexer_blocks WHERE chainId=? AND contractAddress=? AND blockNumber=?").get(chainId,address,cursor);
    const current=await provider.getBlock(cursor);
    if(!saved||!current||saved.blockHash.toLowerCase()!==current.hash.toLowerCase()){
      let ancestor=-1;
      for(let n=cursor;n>=Math.max(0,cursor-2000);n--){
        const old=db.prepare("SELECT blockHash FROM blockchain_indexer_blocks WHERE chainId=? AND contractAddress=? AND blockNumber=?").get(chainId,address,n);
        const now=await provider.getBlock(n);
        if(old&&now&&old.blockHash.toLowerCase()===now.hash.toLowerCase()){ancestor=n;break;}
      }
      if(ancestor<0)throw new Error("Reorganization exceeds the 2,000-block recovery window. Manual recovery required.");
      rollback(db,chainId,address,ancestor); cursor=ancestor;
    }
  }
  const reincludedOperations = await quarantineReincludedOperations(db, provider, { chainId, contractAddress: address });
  const counts={applied:0,reviewRequired:0,appManaged:0,duplicates:0};
  const topics=["TransferSingle","TransferBatch"].map(name=>chain.iface.getEvent(name).topicHash);
  for(let start=cursor+1;start<=safeHead;start+=CHUNK_SIZE){
    const end=Math.min(safeHead,start+CHUNK_SIZE-1);
    const logs=await provider.getLogs({address,fromBlock:start,toBlock:end,topics:[topics]});
    const blocks=[];
    for(let n=start;n<=end;n++){const b=await provider.getBlock(n);if(b)blocks.push({n,hash:b.hash});}
    const commit=db.transaction(()=>{
      for(const b of blocks)db.prepare("INSERT INTO blockchain_indexer_blocks(chainId,contractAddress,blockNumber,blockHash) VALUES(?,?,?,?) ON CONFLICT(chainId,contractAddress,blockNumber) DO UPDATE SET blockHash=excluded.blockHash").run(chainId,address,b.n,b.hash);
      for(const log of logs){
        const parsed=chain.iface.parseLog(log); if(!parsed)continue;
        const base={blockNumber:Number(log.blockNumber),blockHash:log.blockHash,txHash:log.transactionHash,logIndex:Number(log.index),eventName:parsed.name};
        const items=parsed.name==="TransferSingle"
          ? [{tokenId:String(parsed.args.id),fromAddress:parsed.args.from,toAddress:parsed.args.to,amount:String(parsed.args.value)}]
          : parsed.args.ids.map((id,i)=>({tokenId:String(id),fromAddress:parsed.args.from,toAddress:parsed.args.to,amount:String(parsed.args.values[i])}));
        for(let i=0;i<items.length;i++){
          const result=applyTransfer(db,{chainId,contractAddress:address},{...base,...items[i],itemIndex:i});
          if(result==="APPLIED")counts.applied++;
          else if(result==="APP_MANAGED")counts.appManaged++;
          else if(result==="DUPLICATE")counts.duplicates++;
          else counts.reviewRequired++;
        }
      }
      db.prepare("INSERT INTO blockchain_indexer_state(chainId,contractAddress,lastBlock) VALUES(?,?,?) ON CONFLICT(chainId,contractAddress) DO UPDATE SET lastBlock=excluded.lastBlock,updatedAt=CURRENT_TIMESTAMP").run(chainId,address,end);
    });
    commit(); cursor=end;
  }
  return {chainId,contractAddress:address,scannedTo:cursor,safeHead,reincludedOperations,...counts};
}

if(require.main===module){
  const db=new Database(process.env.CARBONCHAIN_DB_PATH||path.join(__dirname,"carbonchain.db"));
  syncExternalEvents(db,{startBlock:Number(process.env.BLOCKCHAIN_DEPLOYMENT_BLOCK||0)}).then(result=>{console.log(JSON.stringify(result,null,2));db.close();}).catch(error=>{console.error("Indexer stopped:",error.message);db.close();process.exitCode=1;});
}
module.exports={ensureSchema,syncExternalEvents,applyTransfer,rollback,quarantineReincludedOperations};
