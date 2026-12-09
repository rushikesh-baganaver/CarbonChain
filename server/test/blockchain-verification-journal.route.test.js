const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Database = require("better-sqlite3");
const { mountBlockchainRoutes } = require("../blockchain-routes");
const WALLET="0x1111111111111111111111111111111111111111", CONTRACT="0x2222222222222222222222222222222222222222", MASTER="0x3333333333333333333333333333333333333333";
const TX="0x"+"ab".repeat(32), REF="0x"+(7).toString(16).padStart(64,"0"), HASH="0x"+"cd".repeat(32);
function fixture(){
 const db=new Database(":memory:");db.pragma("foreign_keys = ON");
 db.exec(`
 CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,email TEXT,role TEXT);
 INSERT INTO users VALUES(1,'reviewer','reviewer@example.test','reviewer');
 CREATE TABLE projects(id INTEGER PRIMARY KEY,name TEXT,type TEXT,location TEXT,description TEXT,carbonReduction REAL,evidence TEXT,status TEXT,cancelledAt TEXT,oracleAssessmentStatus TEXT,oracleAssessmentId TEXT,blockchainProjectRef TEXT,blockchainRegistrationStatus TEXT,blockchainTokenId TEXT);
 INSERT INTO projects VALUES(7,'Wind project','Wind','Nashik','Test project',100,'evidence','Pending Verification',NULL,'READY_FOR_HUMAN_REVIEW','assessment-7','${REF}','CONFIRMED','7');
 CREATE TABLE carbon_credits(id INTEGER PRIMARY KEY,tokenId TEXT,totalCredits REAL,availableCredits REAL,pricePerCredit REAL,status TEXT);
 CREATE TABLE retirement_requests(id INTEGER PRIMARY KEY,projectId INTEGER,userId INTEGER,tokenId TEXT,credits REAL,status TEXT);
 CREATE TABLE retirements(id INTEGER PRIMARY KEY,projectId INTEGER,userId INTEGER,tokenId TEXT,credits REAL,amount REAL,reason TEXT,retirementReference TEXT,retiredAt TEXT);
 CREATE TABLE trades(id INTEGER PRIMARY KEY,userId INTEGER,tokenId TEXT,credits REAL,pricePerCredit REAL,totalAmount REAL,type TEXT);
 CREATE TABLE oracle_assessments(id INTEGER PRIMARY KEY,projectId INTEGER,assessmentId TEXT,assessmentStatus TEXT,responseJson TEXT);
 INSERT INTO oracle_assessments(projectId,assessmentId,assessmentStatus,responseJson) VALUES(7,'assessment-7','READY_FOR_HUMAN_REVIEW','{}');
 CREATE TABLE blockchain_wallets(id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER NOT NULL,address TEXT NOT NULL UNIQUE,verifiedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE);
 INSERT INTO blockchain_wallets(userId,address) VALUES(1,'0x1111111111111111111111111111111111111111');
 `);
 return db;
}
function fakeChain({success=true,eventPresent=true}={}){
 const tx={from:WALLET,to:CONTRACT,data:"0x5678"};
 const ev=eventPresent?{name:"ProjectVerificationRecorded",logIndex:4,args:{projectRef:REF,tokenId:7n,verificationHash:HASH,verifier:WALLET}}:null;
 return {
 ROLE_HASHES:{VERIFIER_ROLE:"0xverifier"},config:()=>({chainId:31337,contractAddress:CONTRACT}),
 hashProjectSnapshot:()=>HASH,encodeProjectVerification:()=>"0x5678",
 assertReady:async()=>({chainId:31337,masterAdmin:MASTER,cfg:{contractAddress:CONTRACT},provider:{getTransaction:async()=>tx},contract:{getProject:async()=>({registered:true,active:true,verified:false}),hasRole:async()=>true}}),
 verifyTransactionReceipt:async()=>({success,chainId:31337,contractAddress:CONTRACT,receipt:{hash:TX,blockNumber:101,logs:[]},events:ev?[ev]:[]})
 };
}
async function start(db,chain){
 const app=express();app.use(express.json());
 const auth=(req,res,next)=>{req.user={id:1,role:"reviewer"};next();};
 const role=(...roles)=>(req,res,next)=>roles.includes(req.user.role)?next():res.sendStatus(403);
 mountBlockchainRoutes(app,db,auth,role,chain);const server=app.listen(0);await new Promise(r=>server.once("listening",r));
 return {server,base:"http://127.0.0.1:"+server.address().port};
}
async function post(base,path,body={}){return fetch(base+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});}
async function intent(base){const r=await post(base,"/api/blockchain/projects/7/verification-intents");assert.equal(r.status,201);return r.json();}
async function submit(base,id){const r=await post(base,`/api/blockchain/operations/${id}/submitted`,{txHash:TX});assert.equal(r.status,200);}
test("verification intent and journal are captured atomically",async t=>{
 const db=fixture(),running=await start(db,fakeChain());t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
 const body=await intent(running.base);assert.equal(body.transaction.operationType,"PROJECT_VERIFICATION");
 assert.deepEqual(db.prepare("SELECT blockchainVerificationStatus,blockchainVerificationHash FROM projects WHERE id=7").get(),{blockchainVerificationStatus:"PENDING",blockchainVerificationHash:HASH});
 assert.deepEqual(db.prepare("SELECT phase,tableName,dependencyGroup FROM blockchain_operation_effect_rows").get(),{phase:"INTENT",tableName:"projects",dependencyGroup:"PROJECT:7"});
});
test("verification intent rolls back if journal capture fails",async t=>{
 const db=fixture(),running=await start(db,fakeChain());t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
 db.exec(`CREATE TRIGGER reject_intent BEFORE INSERT ON blockchain_operation_effect_rows BEGIN SELECT RAISE(ABORT,'injected journal failure'); END;`);
 const r=await post(running.base,"/api/blockchain/projects/7/verification-intents");assert.equal(r.status,400);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operations").get().n,0);
 assert.deepEqual(db.prepare("SELECT blockchainVerificationStatus,blockchainVerificationHash FROM projects WHERE id=7").get(),{blockchainVerificationStatus:null,blockchainVerificationHash:null});
 assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_journals").get().n,0);
});
test("verification submission and confirmation journal project and operation effects",async t=>{
 const db=fixture(),running=await start(db,fakeChain());t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
 const body=await intent(running.base),id=body.transaction.operationId;await submit(running.base,id);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='SUBMISSION'").get().n,1);
 const r=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash:TX});assert.equal(r.status,200);
 assert.deepEqual(db.prepare("SELECT status,blockchainVerificationStatus,blockchainVerificationTxHash,blockchainVerificationBlockNumber,blockchainVerificationLogIndex FROM projects WHERE id=7").get(),{status:"Verified",blockchainVerificationStatus:"CONFIRMED",blockchainVerificationTxHash:TX,blockchainVerificationBlockNumber:101,blockchainVerificationLogIndex:4});
 assert.deepEqual(db.prepare("SELECT status,blockNumber,logIndex FROM blockchain_operations WHERE id=?").get(id),{status:"CONFIRMED",blockNumber:101,logIndex:4});
 assert.deepEqual(db.prepare("SELECT state,txHash,blockNumber,logIndex FROM blockchain_operation_journals WHERE operationId=?").get(id),{state:"APPLIED",txHash:TX,blockNumber:101,logIndex:4});
 assert.deepEqual(db.prepare("SELECT phase,tableName FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? ORDER BY e.sequence").all(id),[{phase:"INTENT",tableName:"projects"},{phase:"SUBMISSION",tableName:"blockchain_operations"},{phase:"CONFIRMATION",tableName:"projects"},{phase:"CONFIRMATION",tableName:"blockchain_operations"}]);
});
test("reverted verification receipt journals failure and leaves project unverified",async t=>{
 const db=fixture(),running=await start(db,fakeChain({success:false,eventPresent:false}));t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
 const body=await intent(running.base),id=body.transaction.operationId;await submit(running.base,id);
 const r=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash:TX});assert.equal(r.status,409);
 assert.deepEqual(db.prepare("SELECT status,blockchainVerificationStatus FROM projects WHERE id=7").get(),{status:"Pending Verification",blockchainVerificationStatus:"FAILED"});
 assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"FAILED");
 assert.deepEqual(db.prepare("SELECT phase,tableName FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? AND phase='FAILURE'").all(id),[{phase:"FAILURE",tableName:"blockchain_operations"},{phase:"FAILURE",tableName:"projects"}]);
 assert.equal(db.prepare("SELECT state FROM blockchain_operation_journals WHERE operationId=?").get(id).state,"APPLIED");
});
test("confirmation journal failure rolls back project verification and operation state",async t=>{
 const db=fixture(),running=await start(db,fakeChain());t.after(async()=>{await new Promise(r=>running.server.close(r));db.close();});
 const body=await intent(running.base),id=body.transaction.operationId;await submit(running.base,id);
 db.exec(`CREATE TRIGGER reject_confirm BEFORE INSERT ON blockchain_operation_effect_rows WHEN NEW.phase='CONFIRMATION' BEGIN SELECT RAISE(ABORT,'injected confirmation journal failure'); END;`);
 const r=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash:TX});assert.equal(r.status,400);
 assert.deepEqual(db.prepare("SELECT status,blockchainVerificationStatus FROM projects WHERE id=7").get(),{status:"Pending Verification",blockchainVerificationStatus:"PENDING"});
 assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"SUBMITTED");
 assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n,0);
});
