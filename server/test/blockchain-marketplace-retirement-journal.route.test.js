const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Database = require("better-sqlite3");
const { mountBlockchainRoutes } = require("../blockchain-routes");

const MASTER = "0x3333333333333333333333333333333333333333";
const SELLER = "0x4444444444444444444444444444444444444444";
const BUYER = "0x5555555555555555555555555555555555555555";
const CONTRACT = "0x2222222222222222222222222222222222222222";
const TX = "0x" + "bc".repeat(32);

function fixture() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT, email TEXT, role TEXT);
    INSERT INTO users VALUES
      (1,'root','root@example.test','master_admin'),
      (2,'seller','seller@example.test','user'),
      (3,'buyer','buyer@example.test','user');
    CREATE TABLE projects(id INTEGER PRIMARY KEY, ownerId INTEGER, status TEXT,
      issuedCredits REAL DEFAULT 0, retiredCredits REAL DEFAULT 0);
    INSERT INTO projects VALUES(7,2,'Verified',100,20);
    CREATE TABLE carbon_credits(id INTEGER PRIMARY KEY, projectId INTEGER, tokenId TEXT,
      totalCredits REAL, availableCredits REAL, pricePerCredit REAL, status TEXT,
      onchainTokenId TEXT, chainId INTEGER, contractAddress TEXT, issuanceTxHash TEXT);
    INSERT INTO carbon_credits VALUES(11,7,'token-7',100,40,10,'Available','7',31337,'${CONTRACT}','0xissue');
    CREATE TABLE credit_price_history(id INTEGER PRIMARY KEY, tokenId TEXT, oldPrice REAL,
      newPrice REAL, changedBy INTEGER, reason TEXT);
    CREATE TABLE portfolio(id INTEGER PRIMARY KEY, userId INTEGER, tokenId TEXT,
      creditsOwned REAL, totalSpent REAL);
    INSERT INTO portfolio VALUES(1,2,'token-7',10,0);
    CREATE TABLE retirement_requests(id INTEGER PRIMARY KEY, projectId INTEGER, userId INTEGER,
      tokenId TEXT, credits REAL, status TEXT, blockchainStatus TEXT,
      retirementReference TEXT, onchainReference TEXT, retirementTxHash TEXT,
      retirementChainId INTEGER, retirementBlockNumber INTEGER, reason TEXT);
    INSERT INTO retirement_requests VALUES(5,7,2,'token-7',5,'Approved',
      'AWAITING_HOLDER_TRANSACTION',NULL,NULL,NULL,NULL,NULL,'Verified offset');
    CREATE TABLE retirements(id INTEGER PRIMARY KEY, projectId INTEGER, userId INTEGER,
      tokenId TEXT, credits REAL, amount REAL, reason TEXT, retirementReference TEXT,
      retiredAt TEXT, onchainReference TEXT, txHash TEXT, chainId INTEGER,
      blockNumber INTEGER, logIndex INTEGER, contractAddress TEXT);
    CREATE TABLE trades(id INTEGER PRIMARY KEY, userId INTEGER, tokenId TEXT, credits REAL,
      pricePerCredit REAL, totalAmount REAL, estimatedValue REAL, type TEXT,
      paymentStatus TEXT, txHash TEXT, chainId INTEGER);
    CREATE TABLE notifications(id INTEGER PRIMARY KEY, userId INTEGER, projectId INTEGER,
      tokenId TEXT, type TEXT, title TEXT, message TEXT);
    CREATE TABLE oracle_assessments(id INTEGER PRIMARY KEY, projectId INTEGER,
      assessmentId TEXT, assessmentStatus TEXT, responseJson TEXT);
    CREATE TABLE blockchain_wallets(id INTEGER PRIMARY KEY AUTOINCREMENT, userId INTEGER NOT NULL,
      address TEXT NOT NULL UNIQUE, verifiedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE);
    INSERT INTO blockchain_wallets(userId,address) VALUES
      (1,'${MASTER}'),(2,'${SELLER}'),(3,'${BUYER}');
  `);
  return db;
}

function chainAdapter(db, operationType, { success = true, eventPresent = true } = {}) {
  const sender = operationType === "MARKET_TRANSFER" ? SELLER : SELLER;
  return {
    config: () => ({ enabled: false, chainId: 31337, contractAddress: CONTRACT }),
    encodeTransfer: () => "0xtransfer",
    encodeDelegatedTransfer: () => "0xdelegated-transfer",
    encodeRetirement: () => "0xretirement",
    encodeDelegatedRetirement: () => "0xdelegated-retirement",
    hasRole: async () => true,
    assertReady: async () => ({
      chainId: 31337,
      masterAdmin: MASTER,
      cfg: { contractAddress: CONTRACT },
      provider: {
        getTransaction: async () => {
          const op = db.prepare("SELECT * FROM blockchain_operations ORDER BY id DESC LIMIT 1").get();
          return { from: op.walletAddress, to: CONTRACT, data: JSON.parse(op.payloadJson).data };
        }
      },
      contract: { balanceOf: async () => 100n, isApprovedForAll: async () => true }
    }),
    verifyTransactionReceipt: async () => {
      const op = db.prepare("SELECT * FROM blockchain_operations ORDER BY id DESC LIMIT 1").get();
      const payload = JSON.parse(op.payloadJson);
      const event = operationType === "MARKET_TRANSFER"
        ? { name: "TransferSingle", logIndex: 6, args: {
            from: payload.sellerAddress, to: payload.buyerAddress,
            id: BigInt(payload.onchainTokenId), value: BigInt(op.quantity)
          } }
        : { name: "CreditsRetired", logIndex: 7, args: {
            holder: payload.holderAddress, tokenId: BigInt(payload.onchainTokenId),
            amount: BigInt(op.quantity), retirementRef: payload.onchainReference,
            retiredBy: op.walletAddress
          } };
      return {
        success,
        chainId: 31337,
        contractAddress: CONTRACT,
        receipt: { hash: TX, blockNumber: 205, logs: [] },
        events: eventPresent ? [event] : []
      };
    }
  };
}

async function start(db, userId, role, chain) {
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { req.user = { id: userId, role }; next(); };
  const requireRole = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.sendStatus(403);
  mountBlockchainRoutes(app, db, auth, requireRole, chain);
  const server = app.listen(0);
  await new Promise(resolve => server.once("listening", resolve));
  return { server, base: "http://127.0.0.1:" + server.address().port };
}

async function post(base, path, body = {}) {
  return fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
async function get(base, path) { return fetch(base + path); }
async function cleanup(t, db, running) {
  t.after(async () => { await new Promise(resolve => running.server.close(resolve)); db.close(); });
}

test("market transfer journals intent, notification, submission, portfolio, inventory and trade effects", async t => {
  const db = fixture();
  const running = await start(db, 3, "user", chainAdapter(db, "MARKET_TRANSFER"));
  await cleanup(t, db, running);

  const intent = await post(running.base, "/api/blockchain/marketplace/transfer-intents", { tokenId: "token-7", credits: 10 });
  assert.equal(intent.status, 201);
  const created = await intent.json();
  const id = created.transaction.operationId;
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifications WHERE type='BLOCKCHAIN_TRANSFER_REQUEST'").get().n, 1);

  const submitted = await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX });
  assert.equal(submitted.status, 200);
  const confirmed = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
  assert.equal(confirmed.status, 200);

  assert.equal(db.prepare("SELECT COUNT(*) n FROM portfolio WHERE userId=2 AND tokenId='token-7'").get().n, 0);
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=3 AND tokenId='token-7'").get().creditsOwned, 10);
  assert.equal(db.prepare("SELECT availableCredits FROM carbon_credits WHERE tokenId='token-7'").get().availableCredits, 30);
  assert.deepEqual(db.prepare("SELECT type,paymentStatus FROM trades ORDER BY id").all(), [
    { type: "SELL", paymentStatus: "NOT_SETTLED" },
    { type: "BUY", paymentStatus: "NOT_SETTLED" }
  ]);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "CONFIRMED");
  assert.equal(db.prepare("SELECT state,txHash,blockNumber,logIndex FROM blockchain_operation_journals WHERE operationId=?").get(id).state, "APPLIED");
  const marketGroups = db.prepare("SELECT DISTINCT dependencyGroup FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? AND dependencyGroup IS NOT NULL ORDER BY dependencyGroup").all(id).map(row => row.dependencyGroup);
  assert.deepEqual(marketGroups, [
    "PORTFOLIO:2:token-7", "PORTFOLIO:3:token-7", "TOKEN:token-7", "TRADE:" + TX, "TRANSFER:" + id
  ]);
  assert.deepEqual(
    db.prepare("SELECT phase,tableName,effectKind FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? ORDER BY e.sequence").all(id),
    [
      { phase: "INTENT", tableName: "blockchain_operations", effectKind: "INSERT" },
      { phase: "INTENT", tableName: "notifications", effectKind: "INSERT" },
      { phase: "SUBMISSION", tableName: "blockchain_operations", effectKind: "UPDATE" },
      { phase: "CONFIRMATION", tableName: "portfolio", effectKind: "UPDATE" },
      { phase: "CONFIRMATION", tableName: "portfolio", effectKind: "DELETE" },
      { phase: "CONFIRMATION", tableName: "portfolio", effectKind: "INSERT" },
      { phase: "CONFIRMATION", tableName: "carbon_credits", effectKind: "UPDATE" },
      { phase: "CONFIRMATION", tableName: "trades", effectKind: "INSERT" },
      { phase: "CONFIRMATION", tableName: "trades", effectKind: "INSERT" },
      { phase: "CONFIRMATION", tableName: "blockchain_operations", effectKind: "UPDATE" }
    ]
  );
});

test("retirement journals intent references, submission, portfolio burn, retirement ledger and project/request effects", async t => {
  const db = fixture();
  const running = await start(db, 2, "user", chainAdapter(db, "RETIREMENT"));
  await cleanup(t, db, running);

  const intent = await get(running.base, "/api/blockchain/retirement-intents/5");
  assert.equal(intent.status, 200);
  const created = await intent.json();
  const id = created.transaction.operationId;
  const requestAfterIntent = db.prepare("SELECT retirementReference,onchainReference FROM retirement_requests WHERE id=5").get();
  assert.ok(requestAfterIntent.retirementReference);
  assert.ok(requestAfterIntent.onchainReference);

  const submitted = await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX });
  assert.equal(submitted.status, 200);
  const confirmed = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
  assert.equal(confirmed.status, 200);

  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=2 AND tokenId='token-7'").get().creditsOwned, 5);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM retirements WHERE txHash=?").get(TX).n, 1);
  assert.equal(db.prepare("SELECT retiredCredits FROM projects WHERE id=7").get().retiredCredits, 25);
  assert.deepEqual(
    db.prepare("SELECT status,blockchainStatus,retirementTxHash,retirementBlockNumber FROM retirement_requests WHERE id=5").get(),
    { status: "Completed", blockchainStatus: "CONFIRMED", retirementTxHash: TX, retirementBlockNumber: 205 }
  );
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "CONFIRMED");
  const retirementGroups = db.prepare("SELECT DISTINCT dependencyGroup FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? AND dependencyGroup IS NOT NULL ORDER BY dependencyGroup").all(id).map(row => row.dependencyGroup);
  assert.deepEqual(retirementGroups, ["PORTFOLIO:2:token-7", "PROJECT:7", "RETIREMENT_REQUEST:5"]);
  assert.deepEqual(
    db.prepare("SELECT phase,tableName,effectKind FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? ORDER BY e.sequence").all(id),
    [
      { phase: "INTENT", tableName: "blockchain_operations", effectKind: "INSERT" },
      { phase: "INTENT", tableName: "retirement_requests", effectKind: "UPDATE" },
      { phase: "SUBMISSION", tableName: "blockchain_operations", effectKind: "UPDATE" },
      { phase: "CONFIRMATION", tableName: "portfolio", effectKind: "UPDATE" },
      { phase: "CONFIRMATION", tableName: "retirements", effectKind: "INSERT" },
      { phase: "CONFIRMATION", tableName: "projects", effectKind: "UPDATE" },
      { phase: "CONFIRMATION", tableName: "retirement_requests", effectKind: "UPDATE" },
      { phase: "CONFIRMATION", tableName: "blockchain_operations", effectKind: "UPDATE" }
    ]
  );
});

test("market transfer journal-write failure rolls back operation and notification intent", async t => {
  const db = fixture();
  const running = await start(db, 3, "user", chainAdapter(db, "MARKET_TRANSFER"));
  await cleanup(t, db, running);
  db.exec("CREATE TRIGGER reject_market_intent BEFORE INSERT ON blockchain_operation_effect_rows BEGIN SELECT RAISE(ABORT,'injected journal failure'); END;");
  const response = await post(running.base, "/api/blockchain/marketplace/transfer-intents", { tokenId: "token-7", credits: 10 });
  assert.equal(response.status, 400);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operations").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifications").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_journals").get().n, 0);
});

test("retirement confirmation journal failure rolls back every local retirement effect", async t => {
  const db = fixture();
  const running = await start(db, 2, "user", chainAdapter(db, "RETIREMENT"));
  await cleanup(t, db, running);
  const intent = await get(running.base, "/api/blockchain/retirement-intents/5");
  assert.equal(intent.status, 200);
  const created = await intent.json();
  const id = created.transaction.operationId;
  const submitted = await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX });
  assert.equal(submitted.status, 200);
  db.exec("CREATE TRIGGER reject_retirement_confirmation BEFORE INSERT ON blockchain_operation_effect_rows WHEN NEW.phase='CONFIRMATION' BEGIN SELECT RAISE(ABORT,'injected journal failure'); END;");
  const confirmed = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
  assert.equal(confirmed.status, 400);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "SUBMITTED");
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=2 AND tokenId='token-7'").get().creditsOwned, 10);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM retirements").get().n, 0);
  assert.equal(db.prepare("SELECT retiredCredits FROM projects WHERE id=7").get().retiredCredits, 20);
  assert.equal(db.prepare("SELECT status FROM retirement_requests WHERE id=5").get().status, "Approved");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n, 0);
});

test("delegated marketplace transfer journals the operation and all reconciliation effects without a holder notification", async t => {
  const db = fixture();
  const running = await start(db, 1, "master_admin", chainAdapter(db, "MARKET_TRANSFER"));
  await cleanup(t, db, running);

  const intent = await post(running.base, "/api/blockchain/marketplace/delegated-transfer-intents", {
    tokenId: "token-7", credits: 10, buyerId: 3
  });
  assert.equal(intent.status, 201);
  const created = await intent.json();
  const id = created.transaction.operationId;
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifications").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='INTENT'").get().n, 3);

  const submitted = await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX });
  assert.equal(submitted.status, 200);
  const confirmed = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
  assert.equal(confirmed.status, 200);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "CONFIRMED");
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=3 AND tokenId='token-7'").get().creditsOwned, 10);
  assert.equal(db.prepare("SELECT availableCredits FROM carbon_credits WHERE tokenId='token-7'").get().availableCredits, 30);

  assert.equal(db.prepare("SELECT COUNT(*) n FROM trades WHERE txHash=?").get(TX).n, 2);
  const delegatedTransferGroups = db.prepare("SELECT DISTINCT dependencyGroup FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? AND dependencyGroup IS NOT NULL ORDER BY dependencyGroup").all(id).map(row => row.dependencyGroup);
  assert.deepEqual(delegatedTransferGroups, [
    "APPROVAL:" + SELLER.toLowerCase() + ":" + MASTER.toLowerCase(),
    "PORTFOLIO:2:token-7",
    "PORTFOLIO:3:token-7",
    "ROLE:" + MASTER.toLowerCase() + ":MARKET_OPERATOR_ROLE",
    "TOKEN:token-7",
    "TRADE:" + TX
  ]);
});

test("delegated retirement journals request preparation and every confirmed retirement effect", async t => {
  const db = fixture();
  const running = await start(db, 1, "master_admin", chainAdapter(db, "RETIREMENT"));
  await cleanup(t, db, running);

  const intent = await post(running.base, "/api/blockchain/retirement-operator-intents/5");
  assert.equal(intent.status, 201);
  const created = await intent.json();
  const id = created.transaction.operationId;
  assert.ok(db.prepare("SELECT onchainReference FROM retirement_requests WHERE id=5").get().onchainReference);
  assert.deepEqual(
    db.prepare("SELECT phase,tableName FROM blockchain_operation_effect_rows ORDER BY sequence").all(),
    [
      { phase: "INTENT", tableName: "blockchain_operations" },
      { phase: "INTENT", tableName: "blockchain_operations" },
      { phase: "INTENT", tableName: "blockchain_operations" },
      { phase: "INTENT", tableName: "retirement_requests" }
    ]
  );

  const submitted = await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX });
  assert.equal(submitted.status, 200);
  const confirmed = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
  assert.equal(confirmed.status, 200);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "CONFIRMED");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM retirements WHERE txHash=?").get(TX).n, 1);
  assert.equal(db.prepare("SELECT retiredCredits FROM projects WHERE id=7").get().retiredCredits, 25);
  assert.equal(db.prepare("SELECT status FROM retirement_requests WHERE id=5").get().status, "Completed");
  const delegatedRetirementGroups = db.prepare("SELECT DISTINCT dependencyGroup FROM blockchain_operation_effect_rows e JOIN blockchain_operation_journals j ON j.id=e.journalId WHERE j.operationId=? AND dependencyGroup IS NOT NULL ORDER BY dependencyGroup").all(id).map(row => row.dependencyGroup);
  assert.deepEqual(delegatedRetirementGroups, [
    "APPROVAL:" + SELLER.toLowerCase() + ":" + MASTER.toLowerCase(),
    "PORTFOLIO:2:token-7",
    "PROJECT:7",
    "RETIREMENT_REQUEST:5",
    "ROLE:" + MASTER.toLowerCase() + ":RETIREMENT_OPERATOR_ROLE"
  ]);
});

test("reverted marketplace transfer is journaled without changing portfolio, inventory or trade rows", async t => {
  const db = fixture();
  const running = await start(db, 3, "user", chainAdapter(db, "MARKET_TRANSFER", { success: false, eventPresent: false }));
  await cleanup(t, db, running);
  const intent = await post(running.base, "/api/blockchain/marketplace/transfer-intents", { tokenId: "token-7", credits: 10 });
  assert.equal(intent.status, 201);
  const created = await intent.json();
  const id = created.transaction.operationId;
  assert.equal((await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX })).status, 200);
  const reverted = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
  assert.equal(reverted.status, 409);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "FAILED");
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=2 AND tokenId='token-7'").get().creditsOwned, 10);
  assert.equal(db.prepare("SELECT availableCredits FROM carbon_credits WHERE tokenId='token-7'").get().availableCredits, 40);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM trades").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='FAILURE'").get().n, 1);
});

test("reverted retirement is journaled without changing retirement ledger, portfolio or project totals", async t => {
  const db = fixture();
  const running = await start(db, 2, "user", chainAdapter(db, "RETIREMENT", { success: false, eventPresent: false }));
  await cleanup(t, db, running);
  const intent = await get(running.base, "/api/blockchain/retirement-intents/5");
  assert.equal(intent.status, 200);
  const created = await intent.json();
  const id = created.transaction.operationId;
  assert.equal((await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX })).status, 200);
  const reverted = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
  assert.equal(reverted.status, 409);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "FAILED");
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=2 AND tokenId='token-7'").get().creditsOwned, 10);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM retirements").get().n, 0);
  assert.equal(db.prepare("SELECT retiredCredits FROM projects WHERE id=7").get().retiredCredits, 20);
  assert.equal(db.prepare("SELECT status FROM retirement_requests WHERE id=5").get().status, "Approved");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='FAILURE'").get().n, 1);
});

test("market transfer event mismatch leaves submitted operation and all local balances unchanged", async t => {
  const db = fixture();
  const running = await start(db, 3, "user", chainAdapter(db, "MARKET_TRANSFER", { eventPresent: false }));
  await cleanup(t, db, running);
  const intent = await post(running.base, "/api/blockchain/marketplace/transfer-intents", { tokenId: "token-7", credits: 10 });
  const id = (await intent.json()).transaction.operationId;
  assert.equal((await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX })).status, 200);
  const mismatch = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
  assert.equal(mismatch.status, 400);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "SUBMITTED");
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=2 AND tokenId='token-7'").get().creditsOwned, 10);
  assert.equal(db.prepare("SELECT availableCredits FROM carbon_credits WHERE tokenId='token-7'").get().availableCredits, 40);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM trades").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n, 0);
});

test("retirement event mismatch leaves request, portfolio and project totals unchanged", async t => {
  const db = fixture();
  const running = await start(db, 2, "user", chainAdapter(db, "RETIREMENT", { eventPresent: false }));
  await cleanup(t, db, running);
  const intent = await get(running.base, "/api/blockchain/retirement-intents/5");
  const id = (await intent.json()).transaction.operationId;
  assert.equal((await post(running.base, `/api/blockchain/operations/${id}/submitted`, { txHash: TX })).status, 200);
  const mismatch = await post(running.base, `/api/blockchain/operations/${id}/confirm`, { txHash: TX });
  assert.equal(mismatch.status, 400);
  assert.equal(db.prepare("SELECT status FROM blockchain_operations WHERE id=?").get(id).status, "SUBMITTED");
  assert.equal(db.prepare("SELECT creditsOwned FROM portfolio WHERE userId=2 AND tokenId='token-7'").get().creditsOwned, 10);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM retirements").get().n, 0);
  assert.equal(db.prepare("SELECT retiredCredits FROM projects WHERE id=7").get().retiredCredits, 20);
  assert.equal(db.prepare("SELECT status FROM retirement_requests WHERE id=5").get().status, "Approved");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM blockchain_operation_effect_rows WHERE phase='CONFIRMATION'").get().n, 0);
});
