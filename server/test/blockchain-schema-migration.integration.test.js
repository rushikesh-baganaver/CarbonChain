const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Database = require("better-sqlite3");
const { mountBlockchainRoutes } = require("../blockchain-routes");

function legacyDatabase() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT, email TEXT, role TEXT);
    INSERT INTO users VALUES(1,'legacy-owner','owner@example.test','user');
    CREATE TABLE projects(id INTEGER PRIMARY KEY, ownerId INTEGER, name TEXT, status TEXT);
    INSERT INTO projects(id,ownerId,name,status) VALUES(7,1,'Legacy wind project','Verified');
    CREATE TABLE carbon_credits(id INTEGER PRIMARY KEY, projectId INTEGER, tokenId TEXT,
      totalCredits REAL, availableCredits REAL, pricePerCredit REAL, status TEXT);
    INSERT INTO carbon_credits VALUES(11,7,'legacy-token',100,80,12.5,'Available');
    CREATE TABLE retirement_requests(id INTEGER PRIMARY KEY, projectId INTEGER, userId INTEGER,
      tokenId TEXT, credits REAL, status TEXT);
    INSERT INTO retirement_requests VALUES(21,7,1,'legacy-token',5,'Pending');
    CREATE TABLE retirements(id INTEGER PRIMARY KEY, projectId INTEGER, userId INTEGER,
      tokenId TEXT, credits REAL, amount REAL, reason TEXT, retirementReference TEXT, retiredAt TEXT);
    CREATE TABLE trades(id INTEGER PRIMARY KEY, userId INTEGER, tokenId TEXT, credits REAL,
      pricePerCredit REAL, totalAmount REAL, type TEXT);
    INSERT INTO trades VALUES(31,1,'legacy-token',2,12.5,25,'BUY');
    CREATE TABLE notifications(id INTEGER PRIMARY KEY, userId INTEGER, projectId INTEGER,
      tokenId TEXT, type TEXT, title TEXT, message TEXT);
    CREATE TABLE oracle_assessments(id INTEGER PRIMARY KEY, projectId INTEGER,
      assessmentId TEXT, assessmentStatus TEXT, responseJson TEXT);
  `);
  return db;
}

function mount(db) {
  const app = express();
  const auth = (req, res, next) => next();
  const role = () => (req, res, next) => next();
  const chain = { config: () => ({ chainId: 31337, contractAddress: null }) };
  mountBlockchainRoutes(app, db, auth, role, chain);
}

test("blockchain startup migration adds required columns without changing legacy records", () => {
  const db = legacyDatabase();
  try {
    mount(db);

    assert.deepEqual(
      db.prepare("SELECT id,ownerId,name,status FROM projects WHERE id=7").get(),
      { id: 7, ownerId: 1, name: "Legacy wind project", status: "Verified" }
    );
    assert.deepEqual(
      db.prepare("SELECT id,projectId,tokenId,totalCredits,availableCredits,pricePerCredit,status FROM carbon_credits WHERE id=11").get(),
      { id: 11, projectId: 7, tokenId: "legacy-token", totalCredits: 100, availableCredits: 80, pricePerCredit: 12.5, status: "Available" }
    );
    assert.deepEqual(
      db.prepare("SELECT id,projectId,userId,tokenId,credits,status FROM retirement_requests WHERE id=21").get(),
      { id: 21, projectId: 7, userId: 1, tokenId: "legacy-token", credits: 5, status: "Pending" }
    );
    assert.equal(db.prepare("SELECT COUNT(*) n FROM trades WHERE id=31").get().n, 1);

    const expectedColumns = {
      carbon_credits: ["onchainTokenId", "chainId", "contractAddress", "issuanceTxHash"],
      retirement_requests: ["blockchainStatus", "retirementReference", "onchainReference", "retirementTxHash", "retirementChainId", "retirementBlockNumber"],
      retirements: ["onchainReference", "txHash", "chainId", "blockNumber", "logIndex", "contractAddress"],
      trades: ["paymentStatus", "estimatedValue", "txHash", "chainId"],
      projects: [
        "blockchainProjectRef", "blockchainRegistrationStatus", "blockchainRegistrationTxHash",
        "blockchainRegistrationBlockNumber", "blockchainRegistrationLogIndex",
        "blockchainVerificationStatus", "blockchainVerificationHash", "blockchainVerificationTxHash",
        "blockchainVerificationBlockNumber", "blockchainVerificationLogIndex", "blockchainTokenId",
        "blockchainChainId", "blockchainContractAddress"
      ]
    };
    for (const [table, columns] of Object.entries(expectedColumns)) {
      const actual = new Set(db.prepare("PRAGMA table_info(" + table + ")").all().map(column => column.name));
      for (const column of columns) assert.ok(actual.has(column), table + "." + column + " should be added");
    }

    assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_journals").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operations").get().n, 0);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally {
    db.close();
  }
});

test("blockchain startup migration is idempotent on an already migrated database", () => {
  const db = legacyDatabase();
  try {
    mount(db);
    mount(db);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM projects").get().n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM carbon_credits").get().n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_journals").get().n, 0);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally {
    db.close();
  }
});
