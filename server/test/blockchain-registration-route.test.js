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
  db.exec(`CREATE TABLE blockchain_wallets (id INTEGER PRIMARY KEY AUTOINCREMENT,userId INTEGER NOT NULL,address TEXT NOT NULL UNIQUE,verifiedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE)`);\n  db.prepare("INSERT INTO blockchain_wallets(userId,address) VALUES (?,?)").run(1,WALLET);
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
  db.exec(`CREATE TRIGGER reject_journal_effect BEFORE INSERT ON blockchain_operation_effect_rows
    BEGIN SELECT RAISE(ABORT,'injected journal write failure'); END;`);
  const running=await start(db,fakeChain());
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
