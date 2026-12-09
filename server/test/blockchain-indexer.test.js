const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const indexer = require("../blockchain-indexer");
const operationJournal = require("../blockchain-operation-journal");

function fixture() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE portfolio(id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER,tokenId TEXT,creditsOwned REAL,totalSpent REAL);
    CREATE TABLE blockchain_wallets(userId INTEGER,address TEXT);
    CREATE TABLE carbon_credits(tokenId TEXT,onchainTokenId TEXT,chainId INTEGER,contractAddress TEXT);
    CREATE TABLE blockchain_operations(
      id INTEGER PRIMARY KEY,operationType TEXT,txHash TEXT,status TEXT,errorMessage TEXT,
      chainId INTEGER,blockNumber INTEGER,logIndex INTEGER,updatedAt TEXT
    );
  `);
  indexer.ensureSchema(db);
  operationJournal.ensureSchema(db);
  db.prepare("INSERT INTO blockchain_wallets(userId,address) VALUES(1,?),(2,?)")
    .run("0x0000000000000000000000000000000000000001","0x0000000000000000000000000000000000000002");
  db.prepare("INSERT INTO carbon_credits(tokenId,onchainTokenId,chainId,contractAddress) VALUES('CC-1','7',31337,?)")
    .run("0x0000000000000000000000000000000000000009");
  db.prepare("INSERT INTO portfolio(userId,tokenId,creditsOwned,totalSpent) VALUES(1,'CC-1',20,0)")
    .run();
  return db;
}

test("external wallet transfer reconciles known holders exactly once", () => {
  const db=fixture();
  const ctx={chainId:31337,contractAddress:"0x0000000000000000000000000000000000000009"};
  const item={txHash:"0x"+"ab".repeat(32),logIndex:4,itemIndex:0,eventName:"TransferSingle",
    blockNumber:10,blockHash:"0x"+"cd".repeat(32),tokenId:"7",
    fromAddress:"0x0000000000000000000000000000000000000001",
    toAddress:"0x0000000000000000000000000000000000000002",amount:"6"};
  assert.equal(indexer.applyTransfer(db,ctx,item),"APPLIED");
  assert.equal(indexer.applyTransfer(db,ctx,item),"DUPLICATE");
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=1 AND tokenId='CC-1'").get().creditsOwned,14);
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=2 AND tokenId='CC-1'").get().creditsOwned,6);
  db.close();
});

test("unlinked, mint and burn events are quarantined for review", () => {
  const db=fixture();
  const ctx={chainId:31337,contractAddress:"0x0000000000000000000000000000000000000009"};
  const base={txHash:"0x"+"ef".repeat(32),logIndex:1,itemIndex:0,eventName:"TransferSingle",
    blockNumber:11,blockHash:"0x"+"12".repeat(32),tokenId:"7",amount:"2",
    fromAddress:"0x0000000000000000000000000000000000000001",
    toAddress:"0x0000000000000000000000000000000000000003"};
  assert.equal(indexer.applyTransfer(db,ctx,base),"REVIEW_REQUIRED");
  assert.equal(indexer.applyTransfer(db,ctx,{...base,txHash:"0x"+"34".repeat(32),fromAddress:"0x0000000000000000000000000000000000000000"}),"REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_indexer_events WHERE status='REVIEW_REQUIRED'").get().n,2);
  db.close();
});

test("confirmed CarbonChain operations are not double-applied", () => {
  const db=fixture();
  const txHash="0x"+"56".repeat(32);
  db.prepare("INSERT INTO blockchain_operations(txHash,status) VALUES(?,'CONFIRMED')").run(txHash);
  const ctx={chainId:31337,contractAddress:"0x0000000000000000000000000000000000000009"};
  const item={txHash,logIndex:0,itemIndex:0,eventName:"TransferSingle",blockNumber:12,blockHash:"0x"+"78".repeat(32),
    tokenId:"7",fromAddress:"0x0000000000000000000000000000000000000001",
    toAddress:"0x0000000000000000000000000000000000000002",amount:"5"};
  assert.equal(indexer.applyTransfer(db,ctx,item),"APP_MANAGED");
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=1 AND tokenId='CC-1'").get().creditsOwned,20);
  db.close();
});


test("reorg quarantines app-managed operations without deleting history or moving the cursor", () => {
  const db=fixture();
  const txHash="0x"+ "90".repeat(32);
  const address="0x0000000000000000000000000000000000000009";
  db.prepare("INSERT INTO blockchain_operations(id,txHash,status) VALUES(9,?,'CONFIRMED')").run(txHash);
  db.prepare("INSERT INTO blockchain_indexer_state(chainId,contractAddress,lastBlock) VALUES(31337,?,20)").run(address);
  db.prepare("INSERT INTO blockchain_indexer_blocks(chainId,contractAddress,blockNumber,blockHash) VALUES(31337,?,19,?)").run(address,"0x"+"11".repeat(32));
  db.prepare("INSERT INTO blockchain_indexer_events(eventKey,chainId,contractAddress,blockNumber,blockHash,txHash,logIndex,itemIndex,eventName,tokenId,fromAddress,toAddress,amount,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'APP_MANAGED')")
    .run("managed-event",31337,address,20,"0x"+"22".repeat(32),txHash,0,0,"TransferSingle","7",
      "0x0000000000000000000000000000000000000001",
      "0x0000000000000000000000000000000000000002","5");
  assert.throws(() => indexer.rollback(db,31337,address,19), /quarantined for manual reconciliation/);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=9").get().status,"REORG_REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT status FROM blockchain_indexer_events WHERE eventKey='managed-event'").get().status,"REORG_REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT lastBlock FROM blockchain_indexer_state WHERE chainId=31337 AND contractAddress=?").get(address).lastBlock,20);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_indexer_blocks WHERE blockNumber=19").get().n,1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_reorg_incidents").get().n,1);
  db.close();
});

test("reorg reverses ordinary externally applied transfers once", () => {
  const db=fixture();
  const address="0x0000000000000000000000000000000000000009";
  db.prepare("UPDATE portfolio SET creditsOwned=14 WHERE userId=1 AND tokenId='CC-1'").run();
  db.prepare("INSERT INTO portfolio(userId,tokenId,creditsOwned,totalSpent) VALUES(2,'CC-1',6,0)").run();
  db.prepare("INSERT INTO blockchain_indexer_events(eventKey,chainId,contractAddress,blockNumber,blockHash,txHash,logIndex,itemIndex,eventName,tokenId,fromAddress,toAddress,amount,status,fromUserId,toUserId) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'APPLIED',1,2)")
    .run("external-event",31337,address,20,"0x"+"22".repeat(32),"0x"+"33".repeat(32),0,0,"TransferSingle","CC-1",
      "0x0000000000000000000000000000000000000001",
      "0x0000000000000000000000000000000000000002","6");
  db.prepare("INSERT INTO blockchain_indexer_state(chainId,contractAddress,lastBlock) VALUES(31337,?,20)").run(address);
  db.prepare("INSERT INTO blockchain_indexer_blocks(chainId,contractAddress,blockNumber,blockHash) VALUES(31337,?,20,?)").run(address,"0x"+"22".repeat(32));
  indexer.rollback(db,31337,address,19);
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=1 AND tokenId='CC-1'").get().creditsOwned,20);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM portfolio WHERE userId=2 AND tokenId='CC-1'").get().n,0);
  assert.equal(db.prepare("SELECT lastBlock FROM blockchain_indexer_state WHERE chainId=31337 AND contractAddress=?").get(address).lastBlock,19);
  db.close();
});


test("managed transaction matching is case-insensitive and remains quarantined", () => {
  const db=fixture();
  const storedHash=("0x"+"ab".repeat(32)).toLowerCase();
  const ctx={chainId:31337,contractAddress:"0x0000000000000000000000000000000000000009"};
  db.prepare("INSERT INTO blockchain_operations(txHash,status) VALUES(?,'CONFIRMED')").run(storedHash);
  const item={txHash:storedHash.toUpperCase().replace("0X","0x"),logIndex:8,itemIndex:0,eventName:"TransferSingle",
    blockNumber:13,blockHash:"0x"+"cd".repeat(32),tokenId:"7",
    fromAddress:"0x0000000000000000000000000000000000000001",
    toAddress:"0x0000000000000000000000000000000000000002",amount:"5"};
  assert.equal(indexer.applyTransfer(db,ctx,item),"APP_MANAGED");
  db.prepare("UPDATE blockchain_operations SET status='REORG_REVIEW_REQUIRED' WHERE txHash=?").run(storedHash);
  const retry={...item,txHash:storedHash.toUpperCase().replace("0X","0x"),logIndex:9};
  assert.equal(indexer.applyTransfer(db,ctx,retry),"REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_indexer_events WHERE status='APP_MANAGED'").get().n,1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_indexer_events WHERE status='REVIEW_REQUIRED'").get().n,1);
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=1 AND tokenId='CC-1'").get().creditsOwned,20);
  db.close();
});

test("reorg quarantines a confirmed non-transfer operation using journal receipt coordinates", () => {
  const db=fixture();
  const address="0x0000000000000000000000000000000000000009";
  const txHash="0x"+"d1".repeat(32);
  const result=db.prepare(`
    INSERT INTO blockchain_operations(operationType,txHash,status,chainId,blockNumber,logIndex,updatedAt)
    VALUES('PROJECT_VERIFICATION',?,'CONFIRMED',31337,20,4,CURRENT_TIMESTAMP)
  `).run(txHash);
  const operation=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(result.lastInsertRowid);
  operationJournal.recordEffect(db,operation,{
    phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:operation.id},
    fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},
    before:{status:"SUBMITTED",txHash,chainId:31337,blockNumber:null,logIndex:null,updatedAt:operation.updatedAt},
    after:operation
  });
  operationJournal.setReceiptMetadata(db,operation.id,{
    chainId:31337,contractAddress:address,txHash,blockNumber:20,logIndex:4
  },"APPLIED");

  assert.throws(() => indexer.rollback(db,31337,address,19), /quarantined for manual reconciliation/);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(operation.id).status,"REORG_REVIEW_REQUIRED");
  assert.deepEqual(
    db.prepare("SELECT operationId,operationType,txHash,blockNumber,status FROM blockchain_reorg_incidents").get(),
    {operationId:operation.id,operationType:"PROJECT_VERIFICATION",txHash,blockNumber:20,status:"REVIEW_REQUIRED"}
  );
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_indexer_events").get().n,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_indexer_blocks").get().n,0);
  db.close();
});

test("reorg conservatively quarantines legacy confirmed operations without journal headers", () => {
  const db=fixture();
  const address="0x0000000000000000000000000000000000000009";
  const txHash="0x"+"d2".repeat(32);
  const result=db.prepare(`
    INSERT INTO blockchain_operations(operationType,txHash,status,chainId,blockNumber,logIndex,updatedAt)
    VALUES('PROJECT_REGISTRATION',?,'CONFIRMED',31337,21,2,CURRENT_TIMESTAMP)
  `).run(txHash);
  assert.throws(() => indexer.rollback(db,31337,address,19), /quarantined for manual reconciliation/);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(result.lastInsertRowid).status,"REORG_REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT operationType FROM blockchain_reorg_incidents WHERE txHash=?").get(txHash).operationType,"PROJECT_REGISTRATION");
  db.close();
});

test("reorg quarantines reverted receipt operations whose receipt block is removed", () => {
  const db=fixture();
  const address="0x0000000000000000000000000000000000000009";
  const txHash="0x"+"d3".repeat(32);
  const result=db.prepare(`
    INSERT INTO blockchain_operations(operationType,txHash,status,chainId,blockNumber,logIndex,updatedAt,errorMessage)
    VALUES('PROJECT_VERIFICATION',?,'FAILED',31337,22,NULL,CURRENT_TIMESTAMP,'Transaction reverted on-chain')
  `).run(txHash);
  const operation=db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(result.lastInsertRowid);
  operationJournal.recordEffect(db,operation,{
    phase:"FAILURE",tableName:"blockchain_operations",rowKey:{id:operation.id},
    fields:{status:true,txHash:true,chainId:true,blockNumber:true,errorMessage:true,updatedAt:true},
    before:{status:"SUBMITTED",txHash,chainId:31337,blockNumber:null,errorMessage:null,updatedAt:operation.updatedAt},
    after:operation
  });
  operationJournal.setReceiptMetadata(db,operation.id,{
    chainId:31337,contractAddress:address,txHash,blockNumber:22,logIndex:null
  },"APPLIED");

  assert.throws(() => indexer.rollback(db,31337,address,19), /quarantined for manual reconciliation/);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(operation.id).status,"REORG_REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT operationType FROM blockchain_reorg_incidents WHERE txHash=?").get(txHash).operationType,"PROJECT_VERIFICATION");
  db.close();
});

test("transaction reappearing after finalized recovery is quarantined, not double-applied", () => {
  const db=fixture();
  const address="0x0000000000000000000000000000000000000009";
  const txHash="0x"+"fe".repeat(32);
  db.prepare("INSERT INTO blockchain_operations(id,operationType,txHash,status,chainId,blockNumber,logIndex,updatedAt) VALUES(77,'MARKET_TRANSFER',?,'REORG_REVERSED',31337,20,0,CURRENT_TIMESTAMP)").run(txHash);
  const item={txHash,logIndex:0,itemIndex:0,eventName:"TransferSingle",blockNumber:30,
    blockHash:"0x"+"99".repeat(32),tokenId:"7",
    fromAddress:"0x0000000000000000000000000000000000000001",
    toAddress:"0x0000000000000000000000000000000000000002",amount:"5"};
  const key=[31337,address.toLowerCase(),txHash.toLowerCase(),0,0].join(":");
  db.prepare("INSERT INTO blockchain_indexer_events(eventKey,chainId,contractAddress,blockNumber,blockHash,txHash,logIndex,itemIndex,eventName,tokenId,fromAddress,toAddress,amount,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'REORG_REVERSED')")
    .run(key,31337,address,20,"0x"+"88".repeat(32),txHash,0,0,"TransferSingle","7",item.fromAddress,item.toAddress,"5");
  assert.equal(indexer.applyTransfer(db,{chainId:31337,contractAddress:address},item),"REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=77").get().status,"REORG_REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT status FROM blockchain_indexer_events WHERE eventKey=?").get(key).status,"REVIEW_REQUIRED");
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=1 AND tokenId='CC-1'").get().creditsOwned,20);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_reorg_incidents WHERE operationId=77").get().n,1);
  db.close();
});


test("re-included non-transfer operation is quarantined using its canonical receipt", async () => {
  const db=fixture();
  const address="0x0000000000000000000000000000000000000009";
  const txHash="0x"+ "e2".repeat(32);
  db.prepare("INSERT INTO blockchain_operations(id,operationType,txHash,status,chainId,blockNumber) VALUES(44,'PROJECT_VERIFICATION',?,'REORG_REVERSED',31337,20)").run(txHash);
  db.prepare(`CREATE TABLE IF NOT EXISTS blockchain_reorg_incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,operationId INTEGER,operationType TEXT,
    chainId INTEGER NOT NULL,contractAddress TEXT NOT NULL,ancestorBlock INTEGER NOT NULL,
    txHash TEXT NOT NULL,blockNumber INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'REVIEW_REQUIRED',
    createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(chainId,contractAddress,txHash,blockNumber)
  )`).run();
  db.prepare("INSERT INTO blockchain_reorg_incidents(operationId,operationType,chainId,contractAddress,ancestorBlock,txHash,blockNumber,status) VALUES(44,'PROJECT_VERIFICATION',31337,?,15,?,20,'RECOVERED')")
    .run(address,txHash);
  const receipt={transactionHash:txHash,blockNumber:30,blockHash:"0x"+"fa".repeat(32),status:1,to:address};
  const provider={
    getTransactionReceipt:async hash=>hash===txHash?receipt:null,
    getTransaction:async()=>({to:address}),
    getBlock:async number=>number===30?{hash:receipt.blockHash}:null
  };
  try {
    const result=await indexer.quarantineReincludedOperations(db,provider,{chainId:31337,contractAddress:address});
    assert.equal(result.length,1);
    assert.equal(result[0].operationId,44);
    assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=44").get().status,"REORG_REVIEW_REQUIRED");
    const incident=db.prepare("SELECT ancestorBlock,blockNumber,status FROM blockchain_reorg_incidents WHERE operationId=44 ORDER BY id DESC LIMIT 1").get();
    assert.deepEqual(incident,{ancestorBlock:15,blockNumber:30,status:"REVIEW_REQUIRED"});
  } finally { db.close(); }
});
