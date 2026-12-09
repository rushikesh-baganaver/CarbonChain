const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Database = require("better-sqlite3");
const { mountBlockchainRoutes } = require("../blockchain-routes");

const WALLET = "0x1111111111111111111111111111111111111111";
const CONTRACT = "0x2222222222222222222222222222222222222222";
const MASTER = "0x3333333333333333333333333333333333333333";

function fixture() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, email TEXT, role TEXT);
    INSERT INTO users(id,username,email,role) VALUES (1,'reviewer','reviewer@example.test','reviewer');
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY, name TEXT, type TEXT, location TEXT, description TEXT,
      carbonReduction REAL, evidence TEXT, status TEXT, cancelledAt TEXT,
      oracleAssessmentStatus TEXT, oracleAssessmentId TEXT
    );
    INSERT INTO projects(id,name,type,location,description,carbonReduction,evidence,status,oracleAssessmentStatus,oracleAssessmentId)
      VALUES (7,'Wind project','Wind','Nashik','Test project',100,'evidence','Pending Verification','READY_FOR_HUMAN_REVIEW','assessment-7');
    CREATE TABLE carbon_credits (id INTEGER PRIMARY KEY, tokenId TEXT, totalCredits REAL, availableCredits REAL, pricePerCredit REAL, status TEXT);
    CREATE TABLE retirement_requests (id INTEGER PRIMARY KEY, projectId INTEGER, userId INTEGER, tokenId TEXT, credits REAL, status TEXT);
    CREATE TABLE retirements (id INTEGER PRIMARY KEY, projectId INTEGER, userId INTEGER, tokenId TEXT, credits REAL, amount REAL, reason TEXT, retirementReference TEXT, retiredAt TEXT);
    CREATE TABLE trades (id INTEGER PRIMARY KEY, userId INTEGER, tokenId TEXT, credits REAL, pricePerCredit REAL, totalAmount REAL, type TEXT);
    CREATE TABLE oracle_assessments (id INTEGER PRIMARY KEY, projectId INTEGER, assessmentId TEXT, assessmentStatus TEXT, responseJson TEXT);
    INSERT INTO oracle_assessments(projectId,assessmentId,assessmentStatus,responseJson)
      VALUES (7,'assessment-7','READY_FOR_HUMAN_REVIEW','{}');
  `);
  db.exec(`CREATE TABLE blockchain_wallets (id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER NOT NULL,address TEXT NOT NULL UNIQUE,verifiedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE)`);
  db.prepare("INSERT INTO blockchain_wallets(userId,address) VALUES (?,?)").run(1,WALLET);
  return db;
}

function fakeChain() {
  return {
    ROLE_HASHES: { PROJECT_REGISTRAR_ROLE: "0xrole" },
    config: () => ({ chainId: 31337, contractAddress: CONTRACT }),
    projectReference: (id) => "0x" + Number(id).toString(16).padStart(64,"0"),
    encodeProjectRegistration: () => "0x1234",
    assertReady: async () => ({
      chainId: 31337, masterAdmin: MASTER, cfg: { contractAddress: CONTRACT },
      contract: {
        getProject: async () => ({ registered: false }),
        hasRole: async () => true
      }
    })
  };
}

async function start(db, chain) {
  const app = express();
  app.use(express.json());
  const auth = (req,res,next) => { req.user = { id: 1, role: "reviewer" }; next(); };
  const role = (...roles) => (req,res,next) => roles.includes(req.user.role) ? next() : res.sendStatus(403);
  mountBlockchainRoutes(app,db,auth,role,chain);
  const server = app.listen(0);
  await new Promise(resolve => server.once("listening",resolve));
  return { server, base: "http://127.0.0.1:"+server.address().port };
}

async function post(base,path,body={}) {
  return fetch(base+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
}

test("registration-intent route writes operation, project intent and journal atomically", async (t) => {
  const db=fixture(), running=await start(db,fakeChain());
  t.after(async()=>{await new Promise(resolve=>running.server.close(resolve));db.close();});
  const response=await post(running.base,"/api/blockchain/projects/7/registration-intents");
  assert.equal(response.status,201);
  const body=await response.json();
  assert.equal(body.projectRef,"0x"+(7).toString(16).padStart(64,"0"));
  assert.equal(body.transaction.operationType,"PROJECT_REGISTRATION");
  const project=db.prepare("SELECT blockchainRegistrationStatus,blockchainProjectRef FROM projects WHERE id=7").get();
  assert.equal(project.blockchainRegistrationStatus,"PENDING");
  assert.equal(project.blockchainProjectRef,body.projectRef);
  const operation=db.prepare("SELECT operationType,status,projectId FROM blockchain_operations").get();
  assert.deepEqual(operation,{operationType:"PROJECT_REGISTRATION",status:"PENDING",projectId:7});
  const journal=db.prepare("SELECT j.state,e.phase,e.tableName FROM blockchain_operation_journals j JOIN blockchain_operation_effect_rows e ON e.journalId=j.id").get();
  assert.deepEqual(journal,{state:"CAPTURING",phase:"INTENT",tableName:"projects"});
});

test("registration-intent route rolls back operation and project update if journal capture fails", async (t) => {
  const db=fixture();
  const running=await start(db,fakeChain());
  db.exec(`CREATE TRIGGER reject_journal_effect BEFORE INSERT ON blockchain_operation_effect_rows
    BEGIN SELECT RAISE(ABORT,'injected journal write failure'); END;`);
  t.after(async()=>{await new Promise(resolve=>running.server.close(resolve));db.close();});
  const response=await post(running.base,"/api/blockchain/projects/7/registration-intents");
  assert.equal(response.status,400);
  const project=db.prepare("SELECT blockchainRegistrationStatus,blockchainProjectRef FROM projects WHERE id=7").get();
  assert.equal(project.blockchainRegistrationStatus,null);
  assert.equal(project.blockchainProjectRef,null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operations").get().n,0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_journals").get().n,0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_effect_rows").get().n,0);
});


function receiptChain({success=true, eventPresent=true, receiptHash=null, sender=WALLET}={}) {
  const txHash="0x"+"ab".repeat(32);
  const projectRef="0x"+(7).toString(16).padStart(64,"0");
  const transaction={from:sender,to:CONTRACT,data:"0x1234"};
  const event=eventPresent?{
    name:"ProjectRegistered",
    logIndex:2,
    args:{projectRef,metadataURI:"carbonchain://projects/7",registrar:WALLET,tokenId:7n}
  }:null;
  const base=fakeChain();
  base.assertReady=async()=>({
    chainId:31337,masterAdmin:MASTER,cfg:{contractAddress:CONTRACT},
    provider:{getTransaction:async()=>transaction},
    contract:{getProject:async()=>({registered:false}),hasRole:async()=>true}
  });
  base.verifyTransactionReceipt=async()=>({
    success,chainId:31337,contractAddress:CONTRACT,
    receipt:{hash:receiptHash||txHash,blockNumber:91,logs:[]},
    events:event?[event]:[]
  });
  return {chain:base,txHash};
}

async function createRegistration(base) {
  const response=await post(base,"/api/blockchain/projects/7/registration-intents");
  assert.equal(response.status,201);
  return response.json();
}

test("submission route records submitted hash and journal effect after validating transaction", async (t) => {
  const db=fixture(), {chain,txHash}=receiptChain(), running=await start(db,chain);
  t.after(async()=>{await new Promise(resolve=>running.server.close(resolve));db.close();});
  const intent=await createRegistration(running.base), id=intent.transaction.operationId;
  const response=await post(running.base,`/api/blockchain/operations/${id}/submitted`,{txHash});
  assert.equal(response.status,200);
  assert.equal(db.prepare("SELECT status,txHash,chainId FROM blockchain_operations WHERE id=?").get(id).status,"SUBMITTED");
  const row=db.prepare(`SELECT e.phase,e.tableName,e.beforeJson,e.afterJson
    FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId
    WHERE j.operationId=? AND e.phase='SUBMISSION'`).get(id);
  assert.equal(row.phase,"SUBMISSION");
  assert.equal(row.tableName,"blockchain_operations");
  assert.match(row.beforeJson,/"status":"PENDING"/);
  assert.match(row.afterJson,/"status":"SUBMITTED"/);
});

test("submission route rejects mismatched calldata without changing operation or journal", async (t) => {
  const db=fixture(), {chain,txHash}=receiptChain();
  const original=chain.assertReady;
  chain.assertReady=async()=>{const ready=await original();ready.provider.getTransaction=async()=>({from:WALLET,to:CONTRACT,data:"0xdead"});return ready;};
  const running=await start(db,chain);
  t.after(async()=>{await new Promise(resolve=>running.server.close(resolve));db.close();});
  const intent=await createRegistration(running.base), id=intent.transaction.operationId;
  const response=await post(running.base,`/api/blockchain/operations/${id}/submitted`,{txHash});
  assert.equal(response.status,400);
  assert.equal(db.prepare("SELECT status,txHash FROM blockchain_operations WHERE id=?").get(id).status,"PENDING");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_effect_rows WHERE phase='SUBMISSION'").get().n,0);
});

test("confirmation route applies verified receipt and journals project plus operation effects", async (t) => {
  const db=fixture(), {chain,txHash}=receiptChain(), running=await start(db,chain);
  t.after(async()=>{await new Promise(resolve=>running.server.close(resolve));db.close();});
  const intent=await createRegistration(running.base), id=intent.transaction.operationId;
  const submitted=await post(running.base,`/api/blockchain/operations/${id}/submitted`,{txHash});
  assert.equal(submitted.status,200);
  const response=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash});
  assert.equal(response.status,200);
  const op=db.prepare("SELECT status,blockNumber,logIndex FROM blockchain_operations WHERE id=?").get(id);
  assert.deepEqual(op,{status:"CONFIRMED",blockNumber:91,logIndex:2});
  const project=db.prepare("SELECT blockchainRegistrationStatus,blockchainTokenId,blockchainRegistrationTxHash FROM projects WHERE id=7").get();
  assert.deepEqual(project,{blockchainRegistrationStatus:"CONFIRMED",blockchainTokenId:"7",blockchainRegistrationTxHash:txHash});
  const journal=db.prepare("SELECT state,txHash,blockNumber,logIndex FROM blockchain_operation_journals WHERE operationId=?").get(id);
  assert.deepEqual(journal,{state:"APPLIED",txHash,blockNumber:91,logIndex:2});
  const phases=db.prepare("SELECT phase,COUNT(*) AS n FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? GROUP BY phase").all(id);
  assert.deepEqual(phases,[{phase:"CONFIRMATION",n:2},{phase:"INTENT",n:1},{phase:"SUBMISSION",n:1}]);
});

test("reverted receipt records failure effects and leaves project unconfirmed", async (t) => {
  const db=fixture(), {chain,txHash}=receiptChain({success:false,eventPresent:false}), running=await start(db,chain);
  t.after(async()=>{await new Promise(resolve=>running.server.close(resolve));db.close();});
  const intent=await createRegistration(running.base), id=intent.transaction.operationId;
  const submitted=await post(running.base,`/api/blockchain/operations/${id}/submitted`,{txHash});
  assert.equal(submitted.status,200);
  const response=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash});
  assert.equal(response.status,409);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"FAILED");
  assert.equal(db.prepare("SELECT blockchainRegistrationStatus FROM projects WHERE id=7").get().blockchainRegistrationStatus,"FAILED");
  const journal=db.prepare("SELECT state FROM blockchain_operation_journals WHERE operationId=?").get(id);
  assert.equal(journal.state,"APPLIED");
  const failureRows=db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? AND e.phase='FAILURE'").get(id).n;
  assert.equal(failureRows,2);
});


test("confirmation rejects a receipt whose hash does not match the requested transaction", async (t) => {
  const db=fixture(), {chain,txHash}=receiptChain({receiptHash:"0x"+"cd".repeat(32)}), running=await start(db,chain);
  t.after(async()=>{await new Promise(resolve=>running.server.close(resolve));db.close();});
  const intent=await createRegistration(running.base), id=intent.transaction.operationId;
  await post(running.base,`/api/blockchain/operations/${id}/submitted`,{txHash});
  const response=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash});
  assert.equal(response.status,400);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"SUBMITTED");
  assert.equal(db.prepare("SELECT blockchainRegistrationStatus FROM projects WHERE id=7").get().blockchainRegistrationStatus,"PENDING");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n,0);
});

test("confirmation rejects a transaction from a different wallet without applying effects", async (t) => {
  const db=fixture(), {chain,txHash}=receiptChain({sender:"0x4444444444444444444444444444444444444444"}), running=await start(db,chain);
  t.after(async()=>{await new Promise(resolve=>running.server.close(resolve));db.close();});
  const intent=await createRegistration(running.base), id=intent.transaction.operationId;
  await post(running.base,`/api/blockchain/operations/${id}/submitted`,{txHash});
  const response=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash});
  assert.equal(response.status,400);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"PENDING");
  assert.equal(db.prepare("SELECT blockchainRegistrationStatus FROM projects WHERE id=7").get().blockchainRegistrationStatus,"PENDING");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n,0);
});

test("unexpected registration event rolls back confirmation and preserves pending state", async (t) => {
  const db=fixture(), {chain,txHash}=receiptChain({eventPresent:false}), running=await start(db,chain);
  t.after(async()=>{await new Promise(resolve=>running.server.close(resolve));db.close();});
  const intent=await createRegistration(running.base), id=intent.transaction.operationId;
  await post(running.base,`/api/blockchain/operations/${id}/submitted`,{txHash});
  const response=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash});
  assert.equal(response.status,400);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"SUBMITTED");
  assert.equal(db.prepare("SELECT blockchainRegistrationStatus FROM projects WHERE id=7").get().blockchainRegistrationStatus,"PENDING");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n,0);
});

test("confirmation journal failure rolls back both project and operation mutations", async (t) => {
  const db=fixture(), {chain,txHash}=receiptChain(), running=await start(db,chain);
  t.after(async()=>{await new Promise(resolve=>running.server.close(resolve));db.close();});
  const intent=await createRegistration(running.base), id=intent.transaction.operationId;
  await post(running.base,`/api/blockchain/operations/${id}/submitted`,{txHash});
  db.exec(`CREATE TRIGGER reject_confirmation_journal BEFORE INSERT ON blockchain_operation_effect_rows
    WHEN NEW.phase='CONFIRMATION'
    BEGIN SELECT RAISE(ABORT,'injected confirmation journal failure'); END;`);
  const response=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash});
  assert.equal(response.status,400);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"SUBMITTED");
  assert.equal(db.prepare("SELECT blockchainRegistrationStatus FROM projects WHERE id=7").get().blockchainRegistrationStatus,"PENDING");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n,0);
  assert.equal(db.prepare("SELECT state FROM blockchain_operation_journals WHERE operationId=?").get(id).state,"CAPTURING");
});

test("failure journal write failure rolls back reverted-receipt database changes", async (t) => {
  const db=fixture(), {chain,txHash}=receiptChain({success:false,eventPresent:false}), running=await start(db,chain);
  t.after(async()=>{await new Promise(resolve=>running.server.close(resolve));db.close();});
  const intent=await createRegistration(running.base), id=intent.transaction.operationId;
  await post(running.base,`/api/blockchain/operations/${id}/submitted`,{txHash});
  db.exec(`CREATE TRIGGER reject_failure_journal BEFORE INSERT ON blockchain_operation_effect_rows
    WHEN NEW.phase='FAILURE'
    BEGIN SELECT RAISE(ABORT,'injected failure journal failure'); END;`);
  const response=await post(running.base,`/api/blockchain/operations/${id}/confirm`,{txHash});
  assert.equal(response.status,400);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status,"SUBMITTED");
  assert.equal(db.prepare("SELECT blockchainRegistrationStatus FROM projects WHERE id=7").get().blockchainRegistrationStatus,"PENDING");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM blockchain_operation_effect_rows WHERE phase='FAILURE'").get().n,0);
});
