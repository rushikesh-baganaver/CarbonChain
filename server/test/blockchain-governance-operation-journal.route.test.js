const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Database = require("better-sqlite3");
const { mountBlockchainRoutes } = require("../blockchain-routes");

const MASTER = "0x3333333333333333333333333333333333333333";
const HOLDER = "0x4444444444444444444444444444444444444444";
const OPERATOR = "0x5555555555555555555555555555555555555555";
const CONTRACT = "0x2222222222222222222222222222222222222222";
const TX = "0x" + "ab".repeat(32);

const scenarios = [
  {
    type: "ROLE_UPDATE",
    userId: 1,
    role: "master_admin",
    path: "/api/master-admin/blockchain/role-intents",
    body: { targetUserId: 2, role: "MARKET_OPERATOR_ROLE", enabled: true },
    data: "0xrole",
    eventName: "OperationalRoleUpdated",
    eventArgs: { account: OPERATOR, role: "0xmarket", enabled: true, changedBy: MASTER },
    logIndex: 3
  },
  {
    type: "PLATFORM_CONTROL",
    userId: 1,
    role: "master_admin",
    path: "/api/master-admin/blockchain/control-intents",
    body: { action: "pause" },
    data: "0xpause",
    eventName: "PlatformPauseChanged",
    eventArgs: { paused: true, changedBy: MASTER },
    logIndex: 4
  },
  {
    type: "APPROVAL",
    userId: 3,
    role: "user",
    path: "/api/blockchain/approval-intents",
    body: { operatorAddress: OPERATOR, approved: true },
    data: "0xapproval",
    eventName: "ApprovalForAll",
    eventArgs: { account: HOLDER, operator: OPERATOR, approved: true },
    logIndex: 5
  }
];

function fixture() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT, email TEXT, role TEXT);
    INSERT INTO users VALUES
      (1, 'root', 'root@example.test', 'master_admin'),
      (2, 'operator', 'operator@example.test', 'admin'),
      (3, 'holder', 'holder@example.test', 'user');
    CREATE TABLE projects(id INTEGER PRIMARY KEY, name TEXT, status TEXT);
    CREATE TABLE carbon_credits(id INTEGER PRIMARY KEY, projectId INTEGER, tokenId TEXT,
      totalCredits REAL, availableCredits REAL, pricePerCredit REAL, status TEXT);
    CREATE TABLE credit_price_history(id INTEGER PRIMARY KEY, tokenId TEXT, oldPrice REAL,
      newPrice REAL, changedBy INTEGER, reason TEXT);
    CREATE TABLE portfolio(id INTEGER PRIMARY KEY, userId INTEGER, tokenId TEXT,
      creditsOwned REAL, totalSpent REAL);
    CREATE TABLE retirement_requests(id INTEGER PRIMARY KEY, projectId INTEGER, userId INTEGER,
      tokenId TEXT, credits REAL, status TEXT);
    CREATE TABLE retirements(id INTEGER PRIMARY KEY, projectId INTEGER, userId INTEGER,
      tokenId TEXT, credits REAL, amount REAL, reason TEXT, retirementReference TEXT, retiredAt TEXT);
    CREATE TABLE trades(id INTEGER PRIMARY KEY, userId INTEGER, tokenId TEXT, credits REAL,
      pricePerCredit REAL, totalAmount REAL, type TEXT);
    CREATE TABLE notifications(id INTEGER PRIMARY KEY, userId INTEGER, projectId INTEGER,
      tokenId TEXT, type TEXT, title TEXT, message TEXT);
    CREATE TABLE oracle_assessments(id INTEGER PRIMARY KEY, projectId INTEGER, assessmentId TEXT,
      assessmentStatus TEXT, responseJson TEXT);
    CREATE TABLE blockchain_wallets(id INTEGER PRIMARY KEY AUTOINCREMENT, userId INTEGER NOT NULL,
      address TEXT NOT NULL UNIQUE, verifiedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE);
    INSERT INTO blockchain_wallets(userId,address) VALUES
      (1,'${MASTER}'), (2,'${OPERATOR}'), (3,'${HOLDER}');
  `);
  return db;
}

function chainAdapter(scenario, { success = true, eventPresent = true } = {}) {
  const sender = scenario.type === "APPROVAL" ? HOLDER : MASTER;
  const event = eventPresent
    ? { name: scenario.eventName, logIndex: scenario.logIndex, args: scenario.eventArgs }
    : null;
  return {
    ROLE_NAMES: ["MARKET_OPERATOR_ROLE", "RETIREMENT_OPERATOR_ROLE"],
    ROLE_HASHES: { MARKET_OPERATOR_ROLE: "0xmarket", RETIREMENT_OPERATOR_ROLE: "0xretire" },
    config: () => ({ enabled: false, chainId: 31337, contractAddress: CONTRACT }),
    normalizeAddress: value => value,
    encodeRoleUpdate: () => scenario.data,
    encodeApproval: () => scenario.data,
    iface: { encodeFunctionData: () => scenario.data },
    assertReady: async () => ({
      chainId: 31337,
      masterAdmin: MASTER,
      paused: false,
      cfg: { contractAddress: CONTRACT },
      provider: { getTransaction: async () => ({ from: sender, to: CONTRACT, data: scenario.data }) },
      contract: { hasRole: async () => false }
    }),
    verifyTransactionReceipt: async () => ({
      success,
      chainId: 31337,
      contractAddress: CONTRACT,
      receipt: { hash: TX, blockNumber: 105, logs: [] },
      events: event ? [event] : []
    })
  };
}

async function start(db, scenario, chain) {
  const app = express();
  app.use(express.json());
  const requireAuth = (req, res, next) => {
    req.user = { id: scenario.userId, role: scenario.role };
    next();
  };
  const requireRole = (...roles) => (req, res, next) =>
    roles.includes(req.user.role) ? next() : res.sendStatus(403);
  mountBlockchainRoutes(app, db, requireAuth, requireRole, chain);
  const server = app.listen(0);
  await new Promise(resolve => server.once("listening", resolve));
  return { server, base: "http://127.0.0.1:" + server.address().port };
}

async function post(base, path, body = {}) {
  return fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

async function createIntent(scenario, options = {}) {
  const db = fixture();
  const chain = chainAdapter(scenario, options);
  const running = await start(db, scenario, chain);
  const response = await post(running.base, scenario.path, scenario.body);
  return { db, running, response };
}

async function close(t, db, running) {
  t.after(async () => {
    await new Promise(resolve => running.server.close(resolve));
    db.close();
  });
}

for (const scenario of scenarios) {
  test(`${scenario.type} intent is captured atomically with Master Admin/holder authority preserved`, async t => {
    const { db, running, response } = await createIntent(scenario);
    await close(t, db, running);
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.transaction.operationType, scenario.type);
    const effects = db.prepare(`
      SELECT e.phase,e.tableName,e.effectKind,e.dependencyGroup,j.chainId,j.contractAddress
      FROM blockchain_operation_effect_rows e
      JOIN blockchain_operation_journals j ON j.id=e.journalId
    `).all();
    assert.equal(effects.length, 1);
    assert.deepEqual(
      { phase: effects[0].phase, tableName: effects[0].tableName, effectKind: effects[0].effectKind },
      { phase: "INTENT", tableName: "blockchain_operations", effectKind: "INSERT" }
    );
    if (scenario.type !== "APPROVAL") {
      assert.equal(effects[0].chainId, 31337);
      assert.equal(effects[0].contractAddress, CONTRACT);
    }
    if (scenario.type === "ROLE_UPDATE") assert.equal(effects[0].dependencyGroup, "ROLE:" + OPERATOR.toLowerCase() + ":MARKET_OPERATOR_ROLE");
    if (scenario.type === "PLATFORM_CONTROL") assert.equal(effects[0].dependencyGroup, "PLATFORM_CONTROL");
    if (scenario.type === "APPROVAL") assert.equal(effects[0].dependencyGroup, "APPROVAL:" + HOLDER.toLowerCase() + ":" + OPERATOR.toLowerCase());
    const operation = db.prepare("SELECT * FROM blockchain_operations WHERE id=?").get(body.transaction.operationId);
    assert.equal(operation.operationType, scenario.type);
    assert.equal(operation.status, "PENDING");
    if (scenario.type === "ROLE_UPDATE") {
      const payload = JSON.parse(operation.payloadJson);
      assert.equal(payload.targetAddress, OPERATOR);
      assert.equal(payload.enabled, true);
    }
    if (scenario.type === "APPROVAL") {
      assert.equal(operation.walletAddress, HOLDER);
      assert.equal(JSON.parse(operation.payloadJson).holderAddress, HOLDER);
    }
  });

  test(`${scenario.type} submission and matching confirmation journal the full operation lifecycle`, async t => {
    const { db, running, response } = await createIntent(scenario);
    await close(t, db, running);
    assert.equal(response.status, 201);
    const created = await response.json();
    const id = created.transaction.operationId;
    const submitted = await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX });
    assert.equal(submitted.status, 200);
    const confirmed = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
    assert.equal(confirmed.status, 200);
    assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "CONFIRMED");
    assert.deepEqual(
      db.prepare(`
        SELECT phase,tableName,effectKind FROM blockchain_operation_effect_rows e
        JOIN blockchain_operation_journals j ON j.id=e.journalId
        WHERE j.operationId=? ORDER BY e.sequence
      `).all(id),
      [
        { phase: "INTENT", tableName: "blockchain_operations", effectKind: "INSERT" },
        { phase: "SUBMISSION", tableName: "blockchain_operations", effectKind: "UPDATE" },
        { phase: "CONFIRMATION", tableName: "blockchain_operations", effectKind: "UPDATE" }
      ]
    );
    assert.deepEqual(
      db.prepare("SELECT state,chainId,txHash,blockNumber,logIndex FROM blockchain_operation_journals WHERE operationId=?").get(id),
      { state: "APPLIED", chainId: 31337, txHash: TX, blockNumber: 105, logIndex: scenario.logIndex }
    );
  });

  test(`${scenario.type} rejects a mismatched/missing confirmation event without partial confirmation`, async t => {
    const { db, running, response } = await createIntent(scenario, { eventPresent: false });
    await close(t, db, running);
    assert.equal(response.status, 201);
    const created = await response.json();
    const id = created.transaction.operationId;
    const submitted = await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX });
    assert.equal(submitted.status, 200);
    const confirmed = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
    assert.equal(confirmed.status, 400);
    assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "SUBMITTED");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n, 0);
    assert.equal(db.prepare("SELECT state FROM blockchain_operation_journals WHERE operationId=?").get(id).state, "CAPTURING");
  });

  test(`${scenario.type} reverted receipt journals failure without applying confirmation effects`, async t => {
    const { db, running, response } = await createIntent(scenario, { success: false, eventPresent: false });
    await close(t, db, running);
    assert.equal(response.status, 201);
    const created = await response.json();
    const id = created.transaction.operationId;
    const submitted = await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX });
    assert.equal(submitted.status, 200);
    const reverted = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
    assert.equal(reverted.status, 409);
    assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "FAILED");
    assert.deepEqual(
      db.prepare(`
        SELECT phase,tableName,effectKind FROM blockchain_operation_effect_rows e
        JOIN blockchain_operation_journals j ON j.id=e.journalId
        WHERE j.operationId=? ORDER BY e.sequence
      `).all(id),
      [
        { phase: "INTENT", tableName: "blockchain_operations", effectKind: "INSERT" },
        { phase: "SUBMISSION", tableName: "blockchain_operations", effectKind: "UPDATE" },
        { phase: "FAILURE", tableName: "blockchain_operations", effectKind: "UPDATE" }
      ]
    );
    assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n, 0);
  });

  test(`${scenario.type} journal-write failure rolls back its intent`, async t => {
    const db = fixture();
    const running = await start(db, scenario, chainAdapter(scenario));
    await close(t, db, running);
    db.exec("CREATE TRIGGER reject_intent BEFORE INSERT ON blockchain_operation_effect_rows BEGIN SELECT RAISE(ABORT,'injected journal failure'); END;");
    const response = await post(running.base, scenario.path, scenario.body);
    assert.equal(response.status, 400);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operations").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_journals").get().n, 0);
  });
}
