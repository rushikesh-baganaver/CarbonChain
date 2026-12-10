const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const journal = require("../blockchain-operation-journal");
const { executeReorgRecovery } = require("../blockchain-operation-recovery-executor");
const indexer = require("../blockchain-indexer");

const CHAIN = 31337;
const CONTRACT = "0x2222222222222222222222222222222222222222";
const TX = "0x" + "aa".repeat(32);

function setup() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE blockchain_operations(
      id INTEGER PRIMARY KEY,operationType TEXT,status TEXT,txHash TEXT,chainId INTEGER,
      blockNumber INTEGER,logIndex INTEGER,errorMessage TEXT,updatedAt TEXT
    );
    CREATE TABLE portfolio(id INTEGER PRIMARY KEY,userId INTEGER,tokenId TEXT,creditsOwned REAL,totalSpent REAL);
    INSERT INTO portfolio VALUES(10,2,'CC-7',90,0);
  `);
  db.exec("CREATE TABLE blockchain_reorg_incidents(id INTEGER PRIMARY KEY,chainId INTEGER,contractAddress TEXT,ancestorBlock INTEGER,txHash TEXT,blockNumber INTEGER,status TEXT)");
  journal.ensureSchema(db);
  const op = { id: 1, operationType: "MARKET_TRANSFER", status: "PENDING", txHash: null,
    chainId: null, blockNumber: null, logIndex: null, errorMessage: null, updatedAt: "t1" };
  db.prepare("INSERT INTO blockchain_operations VALUES(1,?,'PENDING',NULL,NULL,NULL,NULL,NULL,'t1')")
    .run(op.operationType);
  journal.recordEffect(db, op, { phase:"INTENT",tableName:"blockchain_operations",rowKey:{id:1},
    fields:{status:true,txHash:true,chainId:true,updatedAt:true},before:null,after:op,effectKind:"INSERT" });
  const beforeSubmit = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  db.prepare("UPDATE blockchain_operations SET status='SUBMITTED',txHash=?,chainId=?,updatedAt='t2' WHERE id=1")
    .run(TX,CHAIN);
  const afterSubmit = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  journal.recordEffect(db, op, { phase:"SUBMISSION",tableName:"blockchain_operations",rowKey:{id:1},
    fields:{status:true,txHash:true,chainId:true,updatedAt:true},before:beforeSubmit,after:afterSubmit });
  const beforePortfolio = db.prepare("SELECT * FROM portfolio WHERE id=10").get();
  db.prepare("UPDATE portfolio SET creditsOwned=100 WHERE id=10").run();
  const afterPortfolio = db.prepare("SELECT * FROM portfolio WHERE id=10").get();
  journal.recordEffect(db, op, { phase:"CONFIRMATION",tableName:"portfolio",rowKey:{id:10},
    fields:{creditsOwned:true},before:beforePortfolio,after:afterPortfolio,dependencyGroup:"TOKEN:CC-7" });
  const beforeOp = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  db.prepare("UPDATE blockchain_operations SET status='REORG_REVIEW_REQUIRED',blockNumber=105,logIndex=3,updatedAt='t3' WHERE id=1").run();
  const afterOp = db.prepare("SELECT * FROM blockchain_operations WHERE id=1").get();
  journal.recordEffect(db, op, { phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:1},
    fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},before:beforeOp,after:afterOp });
  journal.setReceiptMetadata(db,1,{chainId:CHAIN,contractAddress:CONTRACT,txHash:TX,blockNumber:105,logIndex:3},"APPLIED");
  db.prepare("INSERT INTO blockchain_reorg_incidents(chainId,contractAddress,ancestorBlock,txHash,blockNumber,status) VALUES(?,?,?,?,?,'REVIEW_REQUIRED')")
    .run(CHAIN,CONTRACT,100,TX,105);
  return db;
}

function addSecondOperation(db) {
  const tx2 = "0x" + "bb".repeat(32);
  db.prepare("INSERT INTO portfolio VALUES(20,3,'CC-8',90,0)").run();

  const op = {
    id:2, operationType:"MARKET_TRANSFER", status:"PENDING",
    txHash:null, chainId:null, blockNumber:null, logIndex:null,
    errorMessage:null, updatedAt:"t1"
  };

  db.prepare("INSERT INTO blockchain_operations VALUES(2,?,'PENDING',NULL,NULL,NULL,NULL,NULL,'t1')")
    .run(op.operationType);

  journal.recordEffect(db, op, {
    phase:"INTENT",tableName:"blockchain_operations",rowKey:{id:2},
    fields:{status:true,txHash:true,chainId:true,updatedAt:true},
    before:null,after:op,effectKind:"INSERT"
  });

  const beforeSubmit = db.prepare("SELECT * FROM blockchain_operations WHERE id=2").get();
  db.prepare("UPDATE blockchain_operations SET status='SUBMITTED',txHash=?,chainId=?,updatedAt='t2' WHERE id=2")
    .run(tx2,CHAIN);
  const afterSubmit = db.prepare("SELECT * FROM blockchain_operations WHERE id=2").get();

  journal.recordEffect(db, op, {
    phase:"SUBMISSION",tableName:"blockchain_operations",rowKey:{id:2},
    fields:{status:true,txHash:true,chainId:true,updatedAt:true},
    before:beforeSubmit,after:afterSubmit
  });

  const beforePortfolio = db.prepare("SELECT * FROM portfolio WHERE id=20").get();
  db.prepare("UPDATE portfolio SET creditsOwned=100 WHERE id=20").run();
  const afterPortfolio = db.prepare("SELECT * FROM portfolio WHERE id=20").get();

  journal.recordEffect(db, op, {
    phase:"CONFIRMATION",tableName:"portfolio",rowKey:{id:20},
    fields:{creditsOwned:true},before:beforePortfolio,after:afterPortfolio,
    dependencyGroup:"TOKEN:CC-8"
  });

  const beforeOp = db.prepare("SELECT * FROM blockchain_operations WHERE id=2").get();
  db.prepare("UPDATE blockchain_operations SET status='REORG_REVIEW_REQUIRED',blockNumber=106,logIndex=4,updatedAt='t3' WHERE id=2").run();
  const afterOp = db.prepare("SELECT * FROM blockchain_operations WHERE id=2").get();

  journal.recordEffect(db, op, {
    phase:"CONFIRMATION",tableName:"blockchain_operations",rowKey:{id:2},
    fields:{status:true,txHash:true,chainId:true,blockNumber:true,logIndex:true,updatedAt:true},
    before:beforeOp,after:afterOp
  });

  journal.setReceiptMetadata(db,2,{
    chainId:CHAIN,contractAddress:CONTRACT,txHash:tx2,blockNumber:106,logIndex:4
  },"APPLIED");

  db.prepare("INSERT INTO blockchain_reorg_incidents(chainId,contractAddress,ancestorBlock,txHash,blockNumber,status) VALUES(?,?,?,?,?,'REVIEW_REQUIRED')")
    .run(CHAIN,CONTRACT,100,tx2,106);

  return tx2;
}
const proof = async operation => ({
  classification:"ORPHANED_PROVEN",txHash:operation.txHash,chainId:CHAIN,
  contractAddress:CONTRACT,ancestorBlock:100,stableHead:180,
  finalityDepth:12,canonicalHeadNumber:192,
  canonicalHeadHash:"0x"+"ab".repeat(32),
  scannedFromBlock:101,scannedThroughBlock:180
});

test("executor restores app rows atomically and retains operation and journal audit", async () => {
  const db=setup();
  try {
    const result=await executeReorgRecovery(db,{operationIds:[1],chainId:CHAIN,contractAddress:CONTRACT,ancestorBlock:100,verifyOrphanProof:proof});
    assert.equal(result.mode,"EXECUTED");
    assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned,90);
    const recoveredOperation=db.prepare("SELECT status,txHash,chainId,blockNumber,logIndex FROM blockchain_operations WHERE id=1").get();
    assert.equal(recoveredOperation.status,"REORG_REVERSED");
    assert.equal(recoveredOperation.txHash,TX);
    assert.equal(recoveredOperation.chainId,CHAIN);
    assert.equal(recoveredOperation.blockNumber,105);
    assert.equal(recoveredOperation.logIndex,3);
    assert.equal(db.prepare("SELECT state FROM blockchain_operation_journals WHERE operationId=1").get().state,"REVERSED");
    assert.equal(db.prepare("SELECT status FROM blockchain_reorg_incidents WHERE txHash=?").get(TX).status,"RECOVERED");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows").get().n,4);
  } finally { db.close(); }
});

test("executor refuses missing-receipt or unproven transactions without writes", async () => {
  const db=setup();
  try {
    await assert.rejects(() => executeReorgRecovery(db,{operationIds:[1],chainId:CHAIN,contractAddress:CONTRACT,ancestorBlock:100,
      verifyOrphanProof:async operation=>({...await proof(operation),classification:"NOT_FOUND_UNPROVEN"})}),
      /canonical orphan proof/);
    assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned,100);
    assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=1").get().status,"REORG_REVIEW_REQUIRED");
  } finally { db.close(); }
});

test("executor aborts when proof is bound to a different transaction", async () => {
  const db=setup();
  try {
    await assert.rejects(() => executeReorgRecovery(db,{operationIds:[1],chainId:CHAIN,contractAddress:CONTRACT,ancestorBlock:100,
      verifyOrphanProof:async operation=>({...await proof(operation),txHash:"0x"+"bb".repeat(32)})}),
      /canonical orphan proof/);
    assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned,100);
  } finally { db.close(); }
});

test("end-to-end recovery re-quarantines a transaction re-included after the database rewind", async () => {
  const db=setup();
  try {
    await executeReorgRecovery(db,{
      operationIds:[1],chainId:CHAIN,contractAddress:CONTRACT,ancestorBlock:100,verifyOrphanProof:proof
    });
    assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned,90);
    const receipt={transactionHash:TX,blockNumber:130,blockHash:"0x"+"cd".repeat(32),status:1,to:CONTRACT};
    const provider={
      getTransactionReceipt:async()=>receipt,
      getTransaction:async()=>({to:CONTRACT}),
      getBlock:async()=>({hash:receipt.blockHash})
    };
    const changed=await indexer.quarantineReincludedOperations(db,provider,{chainId:CHAIN,contractAddress:CONTRACT});
    assert.equal(changed.length,1);
    assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=1").get().status,"REORG_REVIEW_REQUIRED");
    assert.equal(db.prepare("SELECT state FROM blockchain_operation_journals WHERE operationId=1").get().state,"QUARANTINED");
    assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned,90);
    assert.equal(db.prepare("SELECT status FROM blockchain_reorg_incidents WHERE txHash=? ORDER BY id DESC LIMIT 1").get(TX).status,"REVIEW_REQUIRED");
  } finally { db.close(); }
});
test("executor refuses operations whose proofs disagree on the canonical snapshot without writes", async () => {
  const db = setup();
  try {
    const tx2 = addSecondOperation(db);
    await assert.rejects(() => executeReorgRecovery(db, {
      operationIds:[1,2], chainId:CHAIN, contractAddress:CONTRACT, ancestorBlock:100,
      verifyOrphanProof:async operation => ({
        ...await proof(operation),
        ...await proof(operation),
        ...(operation.txHash === tx2 ? {canonicalHeadHash:"0x"+"cd".repeat(32)} : {})
      })
    }), /same canonical chain snapshot/);
    assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned,100);
    assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=20").get().creditsOwned,100);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operations WHERE status='REORG_REVIEW_REQUIRED'").get().n,2);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_reorg_incidents WHERE status='REVIEW_REQUIRED'").get().n,2);
  } finally { db.close(); }
});
test("executor rejects malformed snapshot metadata without database writes", async () => { const cases = [["invalid head hash",p=>({...p,canonicalHeadHash:"bad"})],["incorrect finality depth",p=>({...p,finalityDepth:11})],["incorrect scan start",p=>({...p,scannedFromBlock:102})],["incorrect scan end",p=>({...p,scannedThroughBlock:179})],["stable head does not cover operation",p=>({...p,stableHead:104,canonicalHeadNumber:116,scannedThroughBlock:104})]]; for (const [label,mutate] of cases) { const db=setup(); try { await assert.rejects(()=>executeReorgRecovery(db,{operationIds:[1],chainId:CHAIN,contractAddress:CONTRACT,ancestorBlock:100,verifyOrphanProof:async operation=>mutate(await proof(operation))}),/inconsistent snapshot metadata|does not cover the operation block/,label); assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE id=10").get().creditsOwned,100,label); assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=1").get().status,"REORG_REVIEW_REQUIRED",label); } finally { db.close(); } } });
