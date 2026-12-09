const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Database = require("better-sqlite3");
const { mountBlockchainRoutes } = require("../blockchain-routes");

const MASTER = "0x3333333333333333333333333333333333333333";
const CONTRACT = "0x2222222222222222222222222222222222222222";
const TX = "0x" + "ab".repeat(32);

function fixture() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,email TEXT,role TEXT);
    INSERT INTO users VALUES(1,'root','root@example.test','master_admin');
    CREATE TABLE projects(
      id INTEGER PRIMARY KEY,name TEXT,status TEXT,tokenizedCredits REAL,issuedCredits REAL,
      blockchainRegistrationStatus TEXT,blockchainVerificationStatus TEXT,blockchainTokenId TEXT
    );
    INSERT INTO projects VALUES(7,'Wind project','Issued',0,100,'CONFIRMED','CONFIRMED','7');
    CREATE TABLE carbon_credits(id INTEGER PRIMARY KEY,tokenId TEXT,totalCredits REAL,availableCredits REAL,pricePerCredit REAL,status TEXT);
    CREATE TABLE retirement_requests(id INTEGER PRIMARY KEY,projectId INTEGER,userId INTEGER,tokenId TEXT,credits REAL,status TEXT);
    CREATE TABLE retirements(id INTEGER PRIMARY KEY,projectId INTEGER,userId INTEGER,tokenId TEXT,credits REAL,amount REAL,reason TEXT,retirementReference TEXT,retiredAt TEXT);
    CREATE TABLE trades(id INTEGER PRIMARY KEY,userId INTEGER,tokenId TEXT,credits REAL,pricePerCredit REAL,totalAmount REAL,type TEXT);
    CREATE TABLE blockchain_wallets(
      id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER NOT NULL,address TEXT NOT NULL UNIQUE,
      verifiedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
    );
    INSERT INTO blockchain_wallets(userId,address) VALUES(1,'${MASTER}');
  `);
  return db;
}

function fakeChain({success=true,eventPresent=true}={}) {
  const tx = {from:MASTER,to:CONTRACT,data:"0x123456"};
  const event = eventPresent ? {
    name:"ProjectIssuanceCapSet",logIndex:9,
    args:{tokenId:7n,cap:100n,changedBy:MASTER}
  } : null;
  return {
    config:()=>({enabled:false,chainId:31337,contractAddress:CONTRACT}),
    encodeIssuanceCap:()=>"0x123456",
    assertReady:async()=>({
      chainId:31337,masterAdmin:MASTER,cfg:{contractAddress:CONTRACT},
      provider:{getTransaction:async()=>tx},
      contract:{issuanceCap:async()=>0n,hasRole:async()=>false}
    }),
    verifyTransactionReceipt:async()=>({
      success,chainId:31337,contractAddress:CONTRACT,
      receipt:{hash:TX,blockNumber:101,logs:[]},events:event?[event]:[]
    })
  };
}

async function start(db, chain) {
  const app=express();app.use(express.json());
  const auth=(req,res,next)=>{req.user={id:1,role:"master_admin"};next();};
  const role=(...roles)=>(req,res,next)=>roles.includes(req.user.role)?next():res.sendStatus(403);
  mountBlockchainRoutes(app,db,auth,role,chain);
  const server=app.listen(0);await new Promise(r=>server.once("listening",r));
  return {server,base:"http://127.0.0.1:"+server.address().port};
}
async function post(base,path,body={}) {
  return fetch(base+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
}
async function createIntent(base) {
  const response=await post(base,"/api/master-admin/blockchain/issuance-cap-intents",{projectId:7});
  assert.equal(response.status,201);
  return response.json();
}
async function submit(base,id) {
  const response=await post(base,`/api/blockchain/operations/${id}/submitted`,{txHash:TX});
  assert.equal(response.status,200);
}

test("issuance-cap intent and journal INSERT are atomic",async t=>{
  const db=fixture(),running=await start(db,fakeChain());
  t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
  const body=await createIntent(running.base),id=body.transaction.operationId;
  assert.equal(body.transaction.operationType,"ISSUANCE_CAP");
  assert.equal(body.approvedCap,100);
  assert.deepEqual(db.prepare("SELECT phase,tableName,effectKind FROM blockchain_operation_effect_rows").get(),
    {phase:"INTENT",tableName:"blockchain_operations",effectKind:"INSERT"});
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"PENDING");
});

test("issuance-cap intent rolls back when journal capture fails",async t=>{
  const db=fixture(),running=await start(db,fakeChain());
  t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
  db.exec("CREATE TRIGGER reject_intent BEFORE INSERT ON blockchain_operation_effect_rows BEGIN SELECT RAISE(ABORT,'injected journal failure'); END;");
  const response=await post(running.base,"/api/master-admin/blockchain/issuance-cap-intents",{projectId:7});
  assert.equal(response.status,400);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operations").get().n,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_journals").get().n,0);
});

test("issuance-cap submission and confirmation are journaled with receipt coordinates",async t=>{
  const db=fixture(),running=await start(db,fakeChain());
  t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
  const body=await createIntent(running.base),id=body.transaction.operationId;
  await submit(running.base,id);
  const response=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash:TX});
  assert.equal(response.status,200);
  assert.deepEqual(db.prepare("SELECT status,blockNumber,logIndex FROM blockchain_operations WHERE id=?").get(id),
    {status:"CONFIRMED",blockNumber:101,logIndex:9});
  assert.deepEqual(db.prepare("SELECT state,txHash,blockNumber,logIndex FROM blockchain_operation_journals WHERE operationId=?").get(id),
    {state:"APPLIED",txHash:TX,blockNumber:101,logIndex:9});
  assert.deepEqual(db.prepare("SELECT phase,tableName FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? ORDER BY e.sequence").all(id),
    [{phase:"INTENT",tableName:"blockchain_operations"},{phase:"SUBMISSION",tableName:"blockchain_operations"},{phase:"CONFIRMATION",tableName:"blockchain_operations"}]);
});

test("reverted issuance-cap transaction journals failure without applying a cap",async t=>{
  const db=fixture(),running=await start(db,fakeChain({success:false,eventPresent:false}));
  t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
  const body=await createIntent(running.base),id=body.transaction.operationId;
  await submit(running.base,id);
  const response=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash:TX});
  assert.equal(response.status,409);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"FAILED");
  assert.deepEqual(db.prepare("SELECT phase,tableName FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? ORDER BY e.sequence").all(id),
    [{phase:"INTENT",tableName:"blockchain_operations"},{phase:"SUBMISSION",tableName:"blockchain_operations"},{phase:"FAILURE",tableName:"blockchain_operations"}]);
  assert.equal(db.prepare("SELECT state FROM blockchain_operation_journals WHERE operationId=?").get(id).state,"APPLIED");
});

test("issuance-cap confirmation rolls back if journal capture fails",async t=>{
  const db=fixture(),running=await start(db,fakeChain());
  t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
  const body=await createIntent(running.base),id=body.transaction.operationId;
  await submit(running.base,id);
  db.exec("CREATE TRIGGER reject_confirmation BEFORE INSERT ON blockchain_operation_effect_rows WHEN NEW.phase='CONFIRMATION' BEGIN SELECT RAISE(ABORT,'injected journal failure'); END;");
  const response=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash:TX});
  assert.equal(response.status,400);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"SUBMITTED");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n,0);
});
