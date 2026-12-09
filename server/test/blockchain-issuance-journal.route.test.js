const test=require("node:test");
const assert=require("node:assert/strict");
const express=require("express");
const Database=require("better-sqlite3");
const {mountBlockchainRoutes}=require("../blockchain-routes");

const MASTER="0x3333333333333333333333333333333333333333";
const OWNER="0x4444444444444444444444444444444444444444";
const CONTRACT="0x2222222222222222222222222222222222222222";
const TX="0x"+"cd".repeat(32);

function fixture(){
 const db=new Database(":memory:");db.pragma("foreign_keys = ON");
 db.exec(`
 CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,email TEXT,role TEXT);
 INSERT INTO users VALUES(1,'root','root@example.test','master_admin');
 INSERT INTO users VALUES(2,'owner','owner@example.test','user');
 CREATE TABLE projects(id INTEGER PRIMARY KEY,name TEXT,status TEXT,tokenizedCredits REAL,issuedCredits REAL,ownerId INTEGER,blockchainRegistrationStatus TEXT,blockchainVerificationStatus TEXT,blockchainTokenId TEXT);
 INSERT INTO projects VALUES(7,'Wind project','Issued',0,100,2,'CONFIRMED','CONFIRMED','7');
 CREATE TABLE carbon_credits(id INTEGER PRIMARY KEY,projectId INTEGER,tokenId TEXT,totalCredits REAL,availableCredits REAL,pricePerCredit REAL,status TEXT);
 CREATE TABLE credit_price_history(id INTEGER PRIMARY KEY,tokenId TEXT,oldPrice REAL,newPrice REAL,changedBy INTEGER,reason TEXT);
 CREATE TABLE portfolio(id INTEGER PRIMARY KEY,userId INTEGER,tokenId TEXT,creditsOwned REAL,totalSpent REAL);
 CREATE TABLE retirement_requests(id INTEGER PRIMARY KEY,projectId INTEGER,userId INTEGER,tokenId TEXT,credits REAL,status TEXT);
 CREATE TABLE retirements(id INTEGER PRIMARY KEY,projectId INTEGER,userId INTEGER,tokenId TEXT,credits REAL,amount REAL,reason TEXT,retirementReference TEXT,retiredAt TEXT);
 CREATE TABLE trades(id INTEGER PRIMARY KEY,userId INTEGER,tokenId TEXT,credits REAL,pricePerCredit REAL,totalAmount REAL,type TEXT);
 CREATE TABLE notifications(id INTEGER PRIMARY KEY,userId INTEGER,projectId INTEGER,tokenId TEXT,type TEXT,title TEXT,message TEXT);
 CREATE TABLE blockchain_wallets(id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER NOT NULL,address TEXT NOT NULL UNIQUE,verifiedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE);
 INSERT INTO blockchain_wallets(userId,address) VALUES(1,'${MASTER}'),(2,'${OWNER}');
 `);
 return db;
}
function fakeChain({success=true,eventPresent=true}={}){
 const tx={from:MASTER,to:CONTRACT,data:"0x123456"};
 const ev=eventPresent?{name:"CreditsIssued",logIndex:5,args:{recipient:OWNER,tokenId:7n,amount:100n,issuedBy:MASTER}}:null;
 return {
  config:()=>({enabled:false,chainId:31337,contractAddress:CONTRACT}),
  encodeIssuance:()=>"0x123456",
  assertReady:async()=>({chainId:31337,masterAdmin:MASTER,cfg:{contractAddress:CONTRACT},
   provider:{getTransaction:async()=>tx},
   contract:{issuanceCap:async()=>100n,hasRole:async()=>false}}),
  verifyTransactionReceipt:async()=>({success,chainId:31337,contractAddress:CONTRACT,
   receipt:{hash:TX,blockNumber:105,logs:[]},events:ev?[ev]:[]})
 };
}
async function start(db,chain){
 const app=express();app.use(express.json());
 const auth=(req,res,next)=>{req.user={id:1,role:"master_admin"};next();};
 const role=(...roles)=>(req,res,next)=>roles.includes(req.user.role)?next():res.sendStatus(403);
 mountBlockchainRoutes(app,db,auth,role,chain);
 const server=app.listen(0);await new Promise(r=>server.once("listening",r));
 return {server,base:"http://127.0.0.1:"+server.address().port};
}
async function post(base,path,body={}){return fetch(base+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});}
async function createIntent(base){
 const r=await post(base,"/api/blockchain/issuance-intents",{projectId:7,pricePerCredit:12.5});
 assert.equal(r.status,201);return r.json();
}
async function submit(base,id){const r=await post(base,`/api/blockchain/operations/${id}/submitted`,{txHash:TX});assert.equal(r.status,200);}

test("issuance intent, submission and all confirmed ledger effects are journaled",async t=>{
 const db=fixture(),running=await start(db,fakeChain());t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
 const body=await createIntent(running.base),id=body.transaction.operationId;
 assert.equal(body.transaction.operationType,"ISSUANCE");
 assert.deepEqual(db.prepare("SELECT phase,tableName,effectKind FROM blockchain_operation_effect_rows").get(),{phase:"INTENT",tableName:"blockchain_operations",effectKind:"INSERT"});
 await submit(running.base,id);
 const response=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash:TX});
 assert.equal(response.status,200);
 assert.deepEqual(db.prepare("SELECT status,tokenizedCredits FROM projects WHERE id=7").get(),{status:"Tokenized",tokenizedCredits:100});
 assert.deepEqual(db.prepare("SELECT totalCredits,availableCredits,pricePerCredit,onchainTokenId,chainId,issuanceTxHash FROM carbon_credits").get(),{totalCredits:100,availableCredits:100,pricePerCredit:12.5,onchainTokenId:"7",chainId:31337,issuanceTxHash:TX});
 assert.deepEqual(db.prepare("SELECT creditsOwned,totalSpent FROM portfolio").get(),{creditsOwned:100,totalSpent:0});
 assert.equal(db.prepare("SELECT COUNT(*) n FROM credit_price_history").get().n,1);
 assert.deepEqual(db.prepare("SELECT state,txHash,blockNumber,logIndex FROM blockchain_operation_journals WHERE operationId=?").get(id),{state:"APPLIED",txHash:TX,blockNumber:105,logIndex:5});
 assert.deepEqual(db.prepare("SELECT phase,tableName,effectKind FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? ORDER BY e.sequence").all(id),[
  {phase:"INTENT",tableName:"blockchain_operations",effectKind:"INSERT"},
  {phase:"SUBMISSION",tableName:"blockchain_operations",effectKind:"UPDATE"},
  {phase:"CONFIRMATION",tableName:"carbon_credits",effectKind:"INSERT"},
  {phase:"CONFIRMATION",tableName:"credit_price_history",effectKind:"INSERT"},
  {phase:"CONFIRMATION",tableName:"portfolio",effectKind:"INSERT"},
  {phase:"CONFIRMATION",tableName:"projects",effectKind:"UPDATE"},
  {phase:"CONFIRMATION",tableName:"blockchain_operations",effectKind:"UPDATE"}
 ]);
});

test("issuance intent rolls back if journal capture fails",async t=>{
 const db=fixture(),running=await start(db,fakeChain());t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
 db.exec("CREATE TRIGGER reject_intent BEFORE INSERT ON blockchain_operation_effect_rows BEGIN SELECT RAISE(ABORT,'injected journal failure'); END;");
 const r=await post(running.base,"/api/blockchain/issuance-intents",{projectId:7,pricePerCredit:12.5});
 assert.equal(r.status,400);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operations").get().n,0);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_journals").get().n,0);
});

test("reverted issuance journals failure and creates no local credit records",async t=>{
 const db=fixture(),running=await start(db,fakeChain({success:false,eventPresent:false}));t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
 const body=await createIntent(running.base),id=body.transaction.operationId;await submit(running.base,id);
 const r=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash:TX});
 assert.equal(r.status,409);
 assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"FAILED");
 assert.equal(db.prepare("SELECT COUNT(*) n FROM carbon_credits").get().n,0);
 assert.deepEqual(db.prepare("SELECT phase,tableName FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? ORDER BY e.sequence").all(id),[
  {phase:"INTENT",tableName:"blockchain_operations"},{phase:"SUBMISSION",tableName:"blockchain_operations"},{phase:"FAILURE",tableName:"blockchain_operations"}
 ]);
});

test("issuance confirmation journal failure rolls back every ledger and project effect",async t=>{
 const db=fixture(),running=await start(db,fakeChain());t.after(async()=>{await new Promise(running.server.close(running.server.close));db.close();});
 const body=await createIntent(running.base),id=body.transaction.operationId;await submit(running.base,id);
 db.exec("CREATE TRIGGER reject_confirmation BEFORE INSERT ON blockchain_operation_effect_rows WHEN NEW.phase='CONFIRMATION' BEGIN SELECT RAISE(ABORT,'injected journal failure'); END;");
 const r=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash:TX});
 assert.equal(r.status,400);
 assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"SUBMITTED");
 assert.equal(db.prepare("SELECT COUNT(*) n FROM carbon_credits").get().n,0);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM credit_price_history").get().n,0);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM portfolio").get().n,0);
 assert.deepEqual(db.prepare("SELECT status,tokenizedCredits FROM projects WHERE id=7").get(),{status:"Issued",tokenizedCredits:0});
 assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n,0);
});
