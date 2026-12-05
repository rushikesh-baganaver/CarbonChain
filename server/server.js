const express = require("express");
const cors = require("cors");
const Database = require("better-sqlite3");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
require("dotenv").config();
const { getBlockchainStatus } = require("./blockchain");
const { prepareContractRoleChange, verifySubmittedRoleTransaction } = require("./blockchain-role-sync");
const { prepareProjectRegistration, verifyProjectRegistrationTransaction } = require("./blockchain-project-registration");
const { prepareProjectVerification, prepareCreditIssuance, verifyLifecycleTransaction, confirmLifecycleTransaction } = require("./blockchain-project-lifecycle");
const { createBlockchainTransactionTable, createTransactionIntent, transitionTransaction, listBlockchainTransactions } = require("./blockchain-transactions");
const { reconcileSubmittedTransactions } = require("./blockchain-reconciliation");
const {
  createWalletTables,
  createWalletChallenge,
  getWalletForUser,
  verifyAndLinkWallet,
  unlinkWallet
} = require("./blockchain-wallets");
const {
  PERMISSIONS: BLOCKCHAIN_PERMISSIONS,
  createBlockchainGovernanceTables,
  establishMasterAdminRoot,
  isMasterAdminRoot,
  listDelegations,
  grantDelegation,
  revokeDelegation,
  hasBlockchainPermission
} = require("./blockchain-governance");

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// ======================================================
// DATABASE AND SAFE MIGRATIONS
// ======================================================

const db = new Database("carbonchain.db");
db.pragma("foreign_keys = ON");

// Preserve blockchain transaction audit records independently of project cleanup.
createBlockchainTransactionTable(db);

function addColumnIfMissing(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((item) => item.name === column)) {
    db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
  }
}

// Projects

db.prepare(`
  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    location TEXT NOT NULL,
    description TEXT NOT NULL,
    carbonReduction REAL NOT NULL,
    evidence TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending Verification'
  )
`).run();

addColumnIfMissing("projects", "issuedCredits", "REAL NOT NULL DEFAULT 0");
addColumnIfMissing("projects", "tokenizedCredits", "REAL NOT NULL DEFAULT 0");
addColumnIfMissing("projects", "retiredCredits", "REAL NOT NULL DEFAULT 0");

addColumnIfMissing("projects", "oracleAssessmentStatus", "TEXT");
addColumnIfMissing("projects", "oracleAssessmentId", "TEXT");
addColumnIfMissing("projects", "oracleAssessedAt", "TEXT");
addColumnIfMissing("projects", "blockchainProjectRef", "TEXT");
addColumnIfMissing("projects", "blockchainRegistrationStatus", "TEXT");
addColumnIfMissing("projects", "blockchainRegistrationTx", "TEXT");
addColumnIfMissing("projects", "blockchainTokenId", "TEXT");
addColumnIfMissing("projects", "blockchainVerificationStatus", "TEXT");
addColumnIfMissing("projects", "blockchainVerificationHash", "TEXT");
addColumnIfMissing("projects", "blockchainVerificationTx", "TEXT");
addColumnIfMissing("projects", "blockchainIssuanceStatus", "TEXT");
addColumnIfMissing("projects", "blockchainIssuanceTx", "TEXT");
addColumnIfMissing("projects", "blockchainIssuanceRef", "TEXT");
addColumnIfMissing("projects", "blockchainIssuanceRecipient", "TEXT");
addColumnIfMissing("projects", "blockchainIssuanceAmount", "TEXT");

db.prepare(`
  CREATE TABLE IF NOT EXISTS oracle_assessments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    projectId INTEGER NOT NULL,
    assessmentId TEXT NOT NULL UNIQUE,
    assessmentStatus TEXT NOT NULL,
    responseJson TEXT NOT NULL,
    assessedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (projectId) REFERENCES projects(id)
  )
`).run();

db.prepare("CREATE INDEX IF NOT EXISTS idx_oracle_assessments_project ON oracle_assessments(projectId)").run();

// User accounts. The legacy Demo Buyer row is retained for local data migration.
db.prepare(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`).run();

db.prepare(`INSERT OR IGNORE INTO users (id, username) VALUES (1, 'Demo Buyer')`).run();

// Authentication and project ownership migrations.
addColumnIfMissing("users", "email", "TEXT");
addColumnIfMissing("users", "passwordHash", "TEXT");
addColumnIfMissing("users", "passwordSalt", "TEXT");
addColumnIfMissing("users", "role", "TEXT NOT NULL DEFAULT 'user'");
addColumnIfMissing("projects", "ownerId", "INTEGER REFERENCES users(id)");
db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL").run();
db.prepare("CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(ownerId)").run();
db.prepare("CREATE TABLE IF NOT EXISTS sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, userId INTEGER NOT NULL, tokenHash TEXT NOT NULL UNIQUE, expiresAt TEXT NOT NULL, createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE)").run();
db.prepare("CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(tokenHash)").run();

// Recover the first registered account as master admin when an older database
// predates the first-account role rule and no master admin exists yet.
const existingMasterAdmin = db.prepare("SELECT id FROM users WHERE role = ? AND email IS NOT NULL LIMIT 1").get("master_admin");
if (!existingMasterAdmin) {
  const earliestRegisteredAccount = db.prepare("SELECT id FROM users WHERE email IS NOT NULL ORDER BY id ASC LIMIT 1").get();
  if (earliestRegisteredAccount) {
    db.prepare("UPDATE users SET role = ? WHERE id = ?").run("master_admin", earliestRegisteredAccount.id);
  }
}

// Governance tables must be initialized only after the users table and its
// authentication migrations exist. The first Master Admin becomes immutable root.
createBlockchainGovernanceTables(db);
establishMasterAdminRoot(db);
createWalletTables(db);
db.exec("CREATE TABLE IF NOT EXISTS blockchain_project_registration_intents (id INTEGER PRIMARY KEY AUTOINCREMENT, projectId INTEGER NOT NULL, actorId INTEGER NOT NULL, projectRef TEXT NOT NULL, metadataURI TEXT NOT NULL, fromAddress TEXT NOT NULL, chainId INTEGER NOT NULL, contractAddress TEXT NOT NULL, calldata TEXT NOT NULL, payloadHash TEXT NOT NULL, status TEXT NOT NULL DEFAULT \"PREPARED\", createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(projectId) REFERENCES projects(id), FOREIGN KEY(actorId) REFERENCES users(id))");
db.exec("CREATE TABLE IF NOT EXISTS blockchain_project_lifecycle_intents (id INTEGER PRIMARY KEY AUTOINCREMENT, projectId INTEGER NOT NULL, actorId INTEGER NOT NULL, operation TEXT NOT NULL, projectRef TEXT NOT NULL, referenceHash TEXT, recipient TEXT, amount TEXT, fromAddress TEXT NOT NULL, chainId INTEGER NOT NULL, contractAddress TEXT NOT NULL, calldata TEXT NOT NULL, payloadHash TEXT NOT NULL, status TEXT NOT NULL DEFAULT \"PREPARED\", createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(projectId) REFERENCES projects(id), FOREIGN KEY(actorId) REFERENCES users(id))");
// Carbon credit tokens

db.prepare(`
  CREATE TABLE IF NOT EXISTS carbon_credits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    projectId INTEGER NOT NULL,
    tokenId TEXT UNIQUE NOT NULL,
    totalCredits REAL NOT NULL,
    availableCredits REAL NOT NULL,
    pricePerCredit REAL NOT NULL DEFAULT 500,
    status TEXT NOT NULL DEFAULT 'Available',
    createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (projectId) REFERENCES projects(id) ON DELETE CASCADE
  )
`).run();

// Portfolio and trade tables are created in their current form, then migrated
// so databases from earlier versions remain usable.
db.prepare(`
  CREATE TABLE IF NOT EXISTS portfolio (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tokenId TEXT NOT NULL,
    creditsOwned REAL NOT NULL DEFAULT 0,
    totalSpent REAL NOT NULL DEFAULT 0,
    FOREIGN KEY (tokenId) REFERENCES carbon_credits(tokenId) ON DELETE CASCADE
  )
`).run();

db.prepare(`
  CREATE TABLE IF NOT EXISTS trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tokenId TEXT NOT NULL,
    credits REAL NOT NULL,
    pricePerCredit REAL NOT NULL,
    totalAmount REAL NOT NULL,
    type TEXT NOT NULL,
    createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (tokenId) REFERENCES carbon_credits(tokenId) ON DELETE CASCADE
  )
`).run();

addColumnIfMissing("portfolio", "userId", "INTEGER REFERENCES users(id)");
addColumnIfMissing("trades", "userId", "INTEGER REFERENCES users(id)");

// The unpurchased balance belongs to the user who registered the project.
// Backfill seller inventory for tokens created before ownership-aware trading.
db.prepare(`
  INSERT INTO portfolio (userId,tokenId,creditsOwned,totalSpent)
  SELECT COALESCE(p.ownerId, (SELECT id FROM users WHERE role = 'master_admin' ORDER BY id LIMIT 1)),
         c.tokenId,c.availableCredits,0
  FROM carbon_credits c
  JOIN projects p ON p.id = c.projectId
  WHERE c.availableCredits > 0
    AND COALESCE(p.ownerId, (SELECT id FROM users WHERE role = 'master_admin' ORDER BY id LIMIT 1)) IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM portfolio pf
      WHERE pf.userId = COALESCE(p.ownerId, (SELECT id FROM users WHERE role = 'master_admin' ORDER BY id LIMIT 1))
        AND pf.tokenId = c.tokenId
    )
`).run();

// Existing records created before user accounts belonged to the original demo buyer.
db.prepare("UPDATE portfolio SET userId = 1 WHERE userId IS NULL").run();
db.prepare("UPDATE trades SET userId = 1 WHERE userId IS NULL").run();

// Permanent retirement ledger. Records are intentionally retained after retirement.
db.prepare(`
  CREATE TABLE IF NOT EXISTS retirements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    projectId INTEGER NOT NULL,
    userId INTEGER NOT NULL,
    tokenId TEXT NOT NULL,
    credits REAL NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    reason TEXT,
    retirementReference TEXT NOT NULL UNIQUE,
    retiredAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (projectId) REFERENCES projects(id),
    FOREIGN KEY (userId) REFERENCES users(id),
    FOREIGN KEY (tokenId) REFERENCES carbon_credits(tokenId)
  )
`).run();

// Migrate a retirement table if an earlier experimental version created it.
addColumnIfMissing("retirements", "userId", "INTEGER REFERENCES users(id)");
addColumnIfMissing("retirements", "tokenId", "TEXT");
addColumnIfMissing("retirements", "credits", "REAL");
addColumnIfMissing("retirements", "amount", "REAL NOT NULL DEFAULT 0");
addColumnIfMissing("retirements", "retirementReference", "TEXT");
addColumnIfMissing("retirements", "retiredAt", "TEXT");
addColumnIfMissing("retirements", "reason", "TEXT");
addColumnIfMissing("retirements", "projectId", "INTEGER");

// Legacy retirement rows may have incomplete fields. Keep them, and assign them
// to the demo user where possible. New retirement rows are fully populated.
db.prepare("UPDATE retirements SET userId = 1 WHERE userId IS NULL").run();
db.prepare("UPDATE retirements SET retiredAt = CURRENT_TIMESTAMP WHERE retiredAt IS NULL").run();
db.prepare("UPDATE retirements SET retirementReference = 'LEGACY-RET-' || id WHERE retirementReference IS NULL").run();

db.prepare("CREATE INDEX IF NOT EXISTS idx_portfolio_user ON portfolio(userId)").run();
db.prepare("CREATE INDEX IF NOT EXISTS idx_trades_user ON trades(userId)").run();
db.prepare("CREATE INDEX IF NOT EXISTS idx_retirements_user ON retirements(userId)").run();
db.prepare("CREATE INDEX IF NOT EXISTS idx_retirements_project ON retirements(projectId)").run();

db.prepare(`
  CREATE TABLE IF NOT EXISTS retirement_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL, tokenId TEXT NOT NULL, projectId INTEGER NOT NULL,
    credits REAL NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'Pending',
    reviewedBy INTEGER, reviewNote TEXT,
    requestedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, reviewedAt TEXT,
    FOREIGN KEY(userId) REFERENCES users(id), FOREIGN KEY(tokenId) REFERENCES carbon_credits(tokenId),
    FOREIGN KEY(projectId) REFERENCES projects(id), FOREIGN KEY(reviewedBy) REFERENCES users(id)
  )
`).run();
db.prepare("CREATE INDEX IF NOT EXISTS idx_retirement_requests_user ON retirement_requests(userId)").run();
db.prepare("CREATE INDEX IF NOT EXISTS idx_retirement_requests_status ON retirement_requests(status)").run();
db.prepare(`
  CREATE TABLE IF NOT EXISTS credit_price_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, tokenId TEXT NOT NULL,
    oldPrice REAL NOT NULL, newPrice REAL NOT NULL, changedBy INTEGER NOT NULL,
    reason TEXT, changedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(tokenId) REFERENCES carbon_credits(tokenId), FOREIGN KEY(changedBy) REFERENCES users(id)
  )
`).run();
db.prepare(`
  CREATE TABLE IF NOT EXISTS project_admin_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, projectId INTEGER NOT NULL, adminId INTEGER NOT NULL,
    reason TEXT, beforeJson TEXT NOT NULL, afterJson TEXT NOT NULL,
    changedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(projectId) REFERENCES projects(id), FOREIGN KEY(adminId) REFERENCES users(id)
  )
`).run();

// Cancellation is a soft-delete: transaction, retirement, and notification history
// remains available for audit after a project leaves the active platform.
addColumnIfMissing("projects", "cancelledAt", "TEXT");
addColumnIfMissing("projects", "cancelledBy", "INTEGER REFERENCES users(id)");
addColumnIfMissing("projects", "cancellationReason", "TEXT");

db.prepare(`
  CREATE TABLE IF NOT EXISTS project_cancellation_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    projectId INTEGER NOT NULL,
    cancelledBy INTEGER NOT NULL,
    reason TEXT NOT NULL,
    portfolioSnapshotJson TEXT NOT NULL,
    tradeCount INTEGER NOT NULL DEFAULT 0,
    retirementCount INTEGER NOT NULL DEFAULT 0,
    cancelledAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(projectId) REFERENCES projects(id),
    FOREIGN KEY(cancelledBy) REFERENCES users(id)
  )
`).run();

db.prepare(`
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    projectId INTEGER,
    tokenId TEXT,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    isRead INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(userId) REFERENCES users(id)
  )
`).run();
db.prepare("CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(userId, isRead, id DESC)").run();
db.prepare("CREATE TABLE IF NOT EXISTS data_reset_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, performedBy INTEGER NOT NULL, mode TEXT NOT NULL, deletedCountsJson TEXT NOT NULL, backupFile TEXT NOT NULL, performedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(performedBy) REFERENCES users(id))").run();


// Demo data is opt-in. A normal startup, including after a reset, stays empty.
if (process.env.SEED_DEMO_DATA === "true") {
  const projectCount = db.prepare("SELECT COUNT(*) AS count FROM projects").get().count;
  if (projectCount === 0) {
    const insertProject = db.prepare(`
      INSERT INTO projects
        (name, type, location, description, carbonReduction, evidence, status,
         issuedCredits, tokenizedCredits, retiredCredits)
      VALUES (?, ?, ?, ?, ?, ?, 'Verified', 0, 0, 0)
    `);
    insertProject.run(
      "Nashik Solar Energy Project", "Renewable Energy", "Nashik, Maharashtra",
      "Solar energy project generating renewable electricity and reducing dependence on fossil-fuel-based power.",
      100, "Solar generation and environmental impact evidence."
    );
    insertProject.run(
      "Nashik Afforestation Project", "Afforestation", "Nashik, Maharashtra",
      "Tree plantation project for carbon sequestration.",
      250, "Tree plantation and carbon sequestration evidence."
    );
  }
}

// One-time ownership migration for accounts that existed before authentication was added.
// The legacy Demo Buyer row has no email and must never be selected as a real account.
const firstRegisteredUser = db.prepare("SELECT id FROM users WHERE email IS NOT NULL ORDER BY id ASC LIMIT 1").get();
if (firstRegisteredUser) {
  // Merge legacy Demo Buyer holdings into the first real account. A seller may
  // already have a portfolio row for the same token, so a plain UPDATE can
  // violate the unique (userId, tokenId) constraint.
  const migrateLegacyOwnership = db.transaction(() => {
    db.prepare("UPDATE projects SET ownerId = ? WHERE ownerId IS NULL").run(firstRegisteredUser.id);

    db.prepare(`
      INSERT INTO portfolio (userId, tokenId, creditsOwned, totalSpent)
      SELECT ?, tokenId, creditsOwned, totalSpent
      FROM portfolio
      WHERE userId = 1
      ON CONFLICT(userId, tokenId) DO UPDATE SET
        creditsOwned = portfolio.creditsOwned + excluded.creditsOwned,
        totalSpent = portfolio.totalSpent + excluded.totalSpent
    `).run(firstRegisteredUser.id);
    db.prepare("DELETE FROM portfolio WHERE userId = 1").run();

    db.prepare("UPDATE trades SET userId = ? WHERE userId = 1").run(firstRegisteredUser.id);
    db.prepare("UPDATE retirements SET userId = ? WHERE userId = 1").run(firstRegisteredUser.id);
  });
  migrateLegacyOwnership();
}
// ======================================================
// HELPERS
// ======================================================

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare("DELETE FROM sessions WHERE expiresAt <= ?").run(new Date().toISOString());
  db.prepare("INSERT INTO sessions (userId, tokenHash, expiresAt) VALUES (?, ?, ?)").run(userId, hashToken(token), expiresAt);
  return token;
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return res.status(401).json({ message: "Please log in to continue." });
  const session = db.prepare("SELECT u.id, u.username, u.email, u.role, s.id AS sessionId FROM sessions s JOIN users u ON u.id = s.userId WHERE s.tokenHash = ? AND s.expiresAt > ?").get(hashToken(token), new Date().toISOString());
  if (!session) return res.status(401).json({ message: "Your session has expired. Please log in again." });
  req.user = { id: session.id, username: session.username, email: session.email, role: session.role };
  req.sessionId = session.sessionId;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ message: "You do not have permission to perform this action." });
    next();
  };
}

function requireMasterAdminRoot(req, res, next) {
  if (!req.user || req.user.role !== "master_admin" || !isMasterAdminRoot(db, req.user.id)) {
    return res.status(403).json({ message: "Only the protected Master Admin root account can perform this action." });
  }
  next();
}

function requireBlockchainPermission(permission) {
  return (req, res, next) => {
    if (!req.user || !hasBlockchainPermission(db, req.user.id, permission)) {
      return res.status(403).json({ message: "Master Admin has not delegated this blockchain permission to your account." });
    }
    next();
  };
}

function getOwnedProject(id, userId) {
  return db.prepare("SELECT * FROM projects WHERE id = ? AND ownerId = ?").get(id, userId);
}

function validPositiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function errorResponse(res, error, message) {
  console.error(message, error);
  return res.status(500).json({ message });
}

// ======================================================
// HEALTH CHECK AND USERS
// ======================================================
app.get("/api/blockchain/status", requireAuth, async (req, res) => {
  try {
    const status = await getBlockchainStatus();
    return res.json(status);
  } catch (error) {
    console.error("Blockchain status check failed:", error);
    return res.status(503).json({
      enabled: process.env.BLOCKCHAIN_ENABLED === "true",
      connected: false,
      message: "Blockchain connection is unavailable. Existing SQLite workflows are unaffected."
    });
  }
});

// Wallet ownership proof. A signed one-time challenge links an EVM address
// to the authenticated CarbonChain account; this does not submit a transaction.
app.get("/api/wallet", requireAuth, (req, res) => {
  const root = db.prepare("SELECT rootUserId FROM master_admin_guard WHERE id = 1").get();
  return res.json(getWalletForUser(db, req.user.id, root?.rootUserId));
});

app.post("/api/wallet/challenge", requireAuth, (req, res) => {
  try {
    const configuredOrigin = String(process.env.APP_ORIGIN || "").trim();
    const requestOrigin = String(req.headers.origin || "").trim();
    if (configuredOrigin && requestOrigin && configuredOrigin !== requestOrigin) {
      return res.status(403).json({ message: "Wallet linking is only allowed from the configured CarbonChain application origin." });
    }
    const origin = configuredOrigin || requestOrigin || "http://localhost:5173";
    const challenge = createWalletChallenge(db, {
      userId: req.user.id,
      chainId: req.body.chainId,
      origin
    });
    return res.status(201).json(challenge);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
});

app.post("/api/wallet/verify", requireAuth, async (req, res) => {
  try {
    const root = db.prepare("SELECT rootUserId FROM master_admin_guard WHERE id = 1").get();
    const result = await verifyAndLinkWallet(db, {
      userId: req.user.id,
      challengeId: req.body.challengeId,
      signature: req.body.signature,
      rootUserId: root?.rootUserId
    });
    return res.json({ message: "Wallet ownership verified and linked successfully.", ...result });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
});

app.delete("/api/wallet", requireAuth, (req, res) => {
  const root = db.prepare("SELECT rootUserId FROM master_admin_guard WHERE id = 1").get();
  try {
    return res.json(unlinkWallet(db, { userId: req.user.id, rootUserId: root?.rootUserId }));
  } catch (error) {
    return res.status(error.code === "ROOT_WALLET_PROTECTED" ? 403 : 400).json({ message: error.message });
  }
});

// Read-only transaction history for platform staff. No endpoint submits
// transactions or changes ledger state until signing and reconciliation exist.
app.get("/api/blockchain/transactions", requireAuth, requireBlockchainPermission("VIEW_TRANSACTIONS"), (req, res) => {
  try {
    const result = listBlockchainTransactions(db, {
      limit: req.query.limit,
      offset: req.query.offset,
      status: req.query.status,
      projectId: req.query.projectId
    });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
});

// Master Admin is the only authority that can grant or revoke delegated
// blockchain permissions. No operational permission can grant governance power.
app.get("/api/master-admin/blockchain/governance", requireAuth, requireMasterAdminRoot, (req, res) => {
  return res.json({
    rootUserId: db.prepare("SELECT rootUserId FROM master_admin_guard WHERE id = 1").get()?.rootUserId ?? null,
    permissions: BLOCKCHAIN_PERMISSIONS,
    delegations: listDelegations(db)
  });
});

app.post("/api/master-admin/blockchain/delegations", requireAuth, requireMasterAdminRoot, (req, res) => {
  try {
    const result = grantDelegation(db, {
      actorId: req.user.id,
      userId: req.body.userId,
      permission: req.body.permission
    });
    return res.status(result.created ? 201 : 200).json(result);
  } catch (error) {
    const status = error.code === "NOT_FOUND" ? 404 : 400;
    return res.status(status).json({ message: error.message });
  }
});

app.delete("/api/master-admin/blockchain/delegations/:id", requireAuth, requireMasterAdminRoot, (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid delegation ID." });
    return res.json(revokeDelegation(db, { actorId: req.user.id, delegationId: id }));
  } catch (error) {
    return res.status(error.code === "NOT_FOUND" ? 404 : 400).json({ message: error.message });
  }
});

app.post("/api/master-admin/blockchain/role-sync/prepare", requireAuth, requireMasterAdminRoot, async (req, res) => {
  try {
    const prepared = await prepareContractRoleChange(db, {
      actorId: req.user.id,
      targetUserId: req.body.targetUserId,
      permission: req.body.permission,
      action: req.body.action
    });
    return res.json({
      message: "Contract role call prepared. No transaction has been sent.",
      transaction: prepared
    });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
});

app.post("/api/master-admin/blockchain/role-sync/submitted", requireAuth, requireMasterAdminRoot, async (req, res) => {
  try {
    const verified = await verifySubmittedRoleTransaction(db, {
      actorId: req.user.id,
      transactionHash: req.body.transactionHash
    });
    const intent = createTransactionIntent(db, verified);
    const transaction = intent.transaction.status === "PENDING"
      ? transitionTransaction(db, intent.transaction.id, "SUBMITTED", { transactionHash: verified.transactionHash })
      : intent.transaction;
    db.prepare("INSERT INTO blockchain_governance_audit (actorId,targetUserId,action,permission,detailsJson) VALUES (?,?,?,?,?)")
      .run(req.user.id, db.prepare("SELECT userId FROM wallet_accounts WHERE lower(walletAddress) = ?").get(verified.toAddress.toLowerCase())?.userId || null,
        "CONTRACT_ROLE_TRANSACTION_SUBMITTED", verified.permission,
        JSON.stringify({ action: verified.operation, transactionHash: verified.transactionHash, transactionId: transaction.id }));
    return res.status(201).json({ message: "MetaMask transaction verified and added to the transaction ledger.", transaction });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
});

app.post("/api/master-admin/blockchain/reconcile", requireAuth, requireMasterAdminRoot, async (req, res) => {
  try {
    const summary = await reconcileSubmittedTransactions(db, { minConfirmations: req.body.minConfirmations, onConfirmed: async (database, transaction, receipt) => { if (["PROJECT_VERIFICATION","CREDIT_ISSUANCE"].includes(transaction.operation)) await confirmLifecycleTransaction(database, transaction, receipt); } });
    return res.json({ message: "Submitted blockchain transactions were checked against on-chain receipts.", summary });
  } catch (error) {
    return res.status(503).json({ message: error.message });
  }
});

app.get("/api/master-admin/blockchain/wallet-audit", requireAuth, requireMasterAdminRoot, (req, res) => {
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
  const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
  const rows = db.prepare(`
    SELECT a.*, u.username AS actorName
    FROM wallet_governance_audit a
    LEFT JOIN users u ON u.id = a.actorId
    ORDER BY a.id DESC LIMIT ? OFFSET ?
  `).all(limit, offset);
  return res.json({ audit: rows, limit, offset });
});

app.get("/api/master-admin/blockchain/audit", requireAuth, requireMasterAdminRoot, (req, res) => {
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
  const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
  const rows = db.prepare(`
    SELECT a.*, actor.username AS actorName, target.username AS targetName
    FROM blockchain_governance_audit a
    LEFT JOIN users actor ON actor.id = a.actorId
    LEFT JOIN users target ON target.id = a.targetUserId
    ORDER BY a.id DESC LIMIT ? OFFSET ?
  `).all(limit, offset);
  return res.json({ audit: rows, limit, offset });
});


app.get("/", (req, res) => {
  res.json({ message: "CarbonChain API is running", status: "OK", database: "SQLite connected" });
});

app.post("/api/auth/register", (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (username.length < 2 || username.length > 50) return res.status(400).json({ message: "Name must be between 2 and 50 characters." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: "Enter a valid email address." });
    if (password.length < 8 || password.length > 128) return res.status(400).json({ message: "Password must contain between 8 and 128 characters." });
    const salt = crypto.randomBytes(16).toString("hex");
    const passwordHash = crypto.scryptSync(password, salt, 64).toString("hex");
    const createUser = db.transaction(() => {
      const existingAccounts = db.prepare("SELECT COUNT(*) AS count FROM users WHERE email IS NOT NULL").get().count;
      const role = existingAccounts === 0 ? "master_admin" : "user";
      const result = db.prepare("INSERT INTO users (username, email, passwordHash, passwordSalt, role) VALUES (?, ?, ?, ?, ?)").run(username, email, passwordHash, salt, role);
      if (role === "master_admin") db.prepare("INSERT OR IGNORE INTO master_admin_guard (id, rootUserId) VALUES (1, ?)").run(result.lastInsertRowid);
      const firstAccount = db.prepare("SELECT id FROM users WHERE email IS NOT NULL ORDER BY id ASC LIMIT 1").get();
      if (firstAccount) {
        db.prepare("UPDATE projects SET ownerId = ? WHERE ownerId IS NULL").run(firstAccount.id);
        db.prepare("UPDATE portfolio SET userId = ? WHERE userId = 1").run(firstAccount.id);
        db.prepare("UPDATE trades SET userId = ? WHERE userId = 1").run(firstAccount.id);
        db.prepare("UPDATE retirements SET userId = ? WHERE userId = 1").run(firstAccount.id);
      }
      return result.lastInsertRowid;
    });
    const userId = createUser();
    const user = db.prepare("SELECT id, username, email, role FROM users WHERE id = ?").get(userId);
    return res.status(201).json({ message: "Account created successfully.", user, token: createSession(userId) });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") return res.status(409).json({ message: "That email address or display name is already registered." });
    return errorResponse(res, error, "Failed to create account.");
  }
});

app.post("/api/auth/login", (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    if (!user || !user.passwordHash || !user.passwordSalt) return res.status(401).json({ message: "Email or password is incorrect." });
    const supplied = crypto.scryptSync(password, user.passwordSalt, 64);
    const stored = Buffer.from(user.passwordHash, "hex");
    if (stored.length !== supplied.length || !crypto.timingSafeEqual(stored, supplied)) return res.status(401).json({ message: "Email or password is incorrect." });
    return res.json({ message: "Login successful.", user: { id: user.id, username: user.username, email: user.email, role: user.role }, token: createSession(user.id) });
  } catch (error) {
    return errorResponse(res, error, "Failed to log in.");
  }
});

app.get("/api/auth/me", requireAuth, (req, res) => res.json({ user: req.user }));
app.post("/api/auth/logout", requireAuth, (req, res) => {
  db.prepare("DELETE FROM sessions WHERE id = ?").run(req.sessionId);
  return res.json({ message: "Logged out successfully." });
});
// Only the original master administrator can view accounts or change admin privileges.
app.get("/api/admin/users", requireAuth, requireMasterAdminRoot, (req, res) => {
  try {
    // Do not select createdAt here: older local databases may predate that column.
    const users = db.prepare("SELECT id, username, email, role FROM users WHERE email IS NOT NULL ORDER BY id ASC").all();
    return res.json({ users });
  } catch (error) {
    return errorResponse(res, error, "Failed to load registered accounts.");
  }
});

app.patch("/api/admin/users/:id/role", requireAuth, requireMasterAdminRoot, (req, res) => {
  const id = Number(req.params.id);
  const role = String(req.body.role || "");
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid user ID." });
  if (!["user", "reviewer", "admin"].includes(role)) return res.status(400).json({ message: "Role must be user, reviewer or admin. Master Admin status is permanently protected." });
  const target = db.prepare("SELECT id, username, role FROM users WHERE id = ? AND email IS NOT NULL").get(id);
  if (!target) return res.status(404).json({ message: "Account not found." });
  if (isMasterAdminRoot(db, id) || target.role === "master_admin") return res.status(403).json({ message: "The protected Master Admin root account cannot be changed." });
  const update = db.transaction(() => {
    db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
    if (!["admin", "reviewer"].includes(role)) {
      db.prepare("UPDATE blockchain_role_delegations SET revokedBy = ?, revokedAt = CURRENT_TIMESTAMP WHERE userId = ? AND revokedAt IS NULL")
        .run(req.user.id, id);
    }
    db.prepare("INSERT INTO blockchain_governance_audit (actorId,targetUserId,action,detailsJson) VALUES (?,?,?,?)")
      .run(req.user.id, id, "ACCOUNT_ROLE_CHANGED", JSON.stringify({ from: target.role, to: role }));
  });
  update();
  return res.json({ message: `Account role changed to ${role}. Any incompatible blockchain delegations were revoked.`, user: { id, username: target.username, role } });
});
// ======================================================
// PROJECTS AND DASHBOARD
// ======================================================

app.put("/api/projects/:id", requireAuth, (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid project ID." });
    const isStaff = ["reviewer", "admin", "master_admin"].includes(req.user.role);
    const project = isStaff ? db.prepare("SELECT * FROM projects WHERE id = ?").get(id) : getOwnedProject(id, req.user.id);
    if (!project) return res.status(404).json({ message: "Project not found." });
    if (project.status === "Cancelled") return res.status(409).json({ message: "Cancelled projects are read-only." });
    if (!isStaff && project.status !== "Pending Verification") return res.status(403).json({ message: "Users can only edit their own projects while pending verification." });
    const { name, type, location, description, carbonReduction, evidence } = req.body;
    for (const [field, value] of Object.entries({ name, type, location, description, evidence })) {
      if (typeof value !== "string" || !value.trim()) return res.status(400).json({ message: field + " is required." });
    }
    const reduction = validPositiveNumber(carbonReduction);
    if (!reduction) return res.status(400).json({ message: "Carbon reduction must be a positive number." });
    if (Number(project.issuedCredits) > 0 && reduction !== Number(project.carbonReduction)) return res.status(409).json({ message: "Estimated reduction cannot be changed after credits have been issued." });
    const updated = { name:name.trim(), type:type.trim(), location:location.trim(), description:description.trim(), carbonReduction:reduction, evidence:evidence.trim() };
    const update = db.transaction(() => {
      db.prepare("UPDATE projects SET name=?,type=?,location=?,description=?,carbonReduction=?,evidence=?,oracleAssessmentStatus=CASE WHEN status='Pending Verification' THEN NULL ELSE oracleAssessmentStatus END,oracleAssessmentId=CASE WHEN status='Pending Verification' THEN NULL ELSE oracleAssessmentId END,oracleAssessedAt=CASE WHEN status='Pending Verification' THEN NULL ELSE oracleAssessedAt END WHERE id=?")
        .run(updated.name,updated.type,updated.location,updated.description,reduction,updated.evidence,id);
      if (isStaff) db.prepare("INSERT INTO project_admin_audit (projectId,adminId,reason,beforeJson,afterJson) VALUES (?,?,?,?,?)").run(id,req.user.id,String(req.body.auditReason || "Administrative project update").trim(),JSON.stringify(project),JSON.stringify(updated));
    });
    update();
    return res.json({ message: isStaff ? "Project updated and recorded in the admin audit log." : "Project updated. Run evidence screening again.", project: db.prepare("SELECT * FROM projects WHERE id=?").get(id) });
  } catch (error) { return errorResponse(res,error,"Failed to update project."); }
});
app.get("/api/projects", requireAuth, (req, res) => {
  try {
    const canViewAll = ["reviewer", "admin", "master_admin"].includes(req.user.role);
    const projects = db.prepare(`
      SELECT p.*,u.username AS ownerUsername,u.email AS ownerEmail
      FROM projects p
      LEFT JOIN users u ON u.id = p.ownerId
      ${canViewAll ? "" : "WHERE p.ownerId = ?"}
      ORDER BY p.id ASC
    `).all(...(canViewAll ? [] : [req.user.id]));
    res.json(projects);
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch projects.");
  }
});

app.get("/api/stats", requireAuth, (req, res) => {
  try {
    const isReviewer = ["reviewer", "admin", "master_admin"].includes(req.user.role);
    const query = `
      SELECT
        COALESCE(SUM(CASE WHEN status IN ('Verified','Issued','Tokenized','Retired') THEN carbonReduction ELSE 0 END), 0) AS totalCarbonCredits,
        SUM(CASE WHEN status IN ('Verified','Issued','Tokenized','Retired') THEN 1 ELSE 0 END) AS verifiedProjects,
        COALESCE(SUM(issuedCredits), 0) AS creditsIssued,
        COALESCE(SUM(retiredCredits), 0) AS creditsRetired,
        COALESCE(SUM(tokenizedCredits), 0) AS tokenizedCredits
      FROM projects ${isReviewer ? "WHERE status <> 'Cancelled'" : "WHERE ownerId = ? AND status <> 'Cancelled'"}
    `;
    const stats = isReviewer ? db.prepare(query).get() : db.prepare(query).get(req.user.id);
    const tradeFilter = isReviewer ? "WHERE t.type = 'BUY'" : "WHERE t.type = 'BUY' AND t.userId = ?";
    const transactionStats = db.prepare(`
      SELECT COUNT(*) AS completedTransactions,
             COALESCE(SUM(t.totalAmount),0) AS transactionVolume
      FROM trades t
      JOIN carbon_credits c ON c.tokenId = t.tokenId
      JOIN projects p ON p.id = c.projectId
      ${tradeFilter}
    `).get(...(isReviewer ? [] : [req.user.id]));
    res.json({ ...stats, ...transactionStats, verifiedProjects: stats.verifiedProjects || 0 });
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch dashboard statistics.");
  }
});

app.post("/api/projects/:id/blockchain-registration/prepare", requireAuth, async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    if (!Number.isSafeInteger(projectId) || projectId <= 0) return res.status(400).json({ message: "Invalid project ID." });
    const prepared = await prepareProjectRegistration(db, { actorId: req.user.id, projectId });
    const insert = db.prepare("INSERT INTO blockchain_project_registration_intents (projectId,actorId,projectRef,metadataURI,fromAddress,chainId,contractAddress,calldata,payloadHash) VALUES (?,?,?,?,?,?,?,?,?)").run(projectId,req.user.id,prepared.projectRef,prepared.metadataURI,prepared.from,prepared.chainId,prepared.contractAddress,prepared.data,prepared.payloadHash);
    return res.json({ message: "Project registration prepared. Review and sign it in MetaMask; no transaction has been sent.", intentId: insert.lastInsertRowid, transaction: prepared });
  } catch (error) { return res.status(400).json({ message: error.message }); }
});

app.post("/api/projects/:id/blockchain-registration/submitted", requireAuth, async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    if (!Number.isSafeInteger(projectId) || projectId <= 0) return res.status(400).json({ message: "Invalid project ID." });
    const verified = await verifyProjectRegistrationTransaction(db, { actorId:req.user.id, projectId, transactionHash:req.body.transactionHash });
    const intent = createTransactionIntent(db, verified);
    const transaction = intent.transaction.status === "PENDING" ? transitionTransaction(db,intent.transaction.id,"SUBMITTED",{transactionHash:verified.transactionHash}) : intent.transaction;
    db.prepare("UPDATE blockchain_project_registration_intents SET status=? WHERE id=? AND status=?").run("SUBMITTED",verified.intentId,"PREPARED");
    db.prepare("UPDATE projects SET blockchainProjectRef=?,blockchainRegistrationStatus=?,blockchainRegistrationTx=? WHERE id=?").run(verified.projectRef,"SUBMITTED",verified.transactionHash,projectId);
    db.prepare("INSERT INTO blockchain_governance_audit (actorId,targetUserId,action,detailsJson) VALUES (?,?,?,?)").run(req.user.id,req.user.id,"PROJECT_REGISTRATION_TRANSACTION_SUBMITTED",JSON.stringify({projectId,projectRef:verified.projectRef,transactionHash:verified.transactionHash,transactionId:transaction.id}));
    return res.status(201).json({ message:"Project registration transaction verified and recorded. Wait for blockchain confirmations.", transaction, project:db.prepare("SELECT * FROM projects WHERE id=?").get(projectId) });
  } catch (error) { return res.status(400).json({ message:error.message }); }
});

app.get("/api/projects/:id/blockchain-registration/status", requireAuth, async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    if (!Number.isSafeInteger(projectId) || projectId <= 0) return res.status(400).json({ message: "Invalid project ID." });
    const project = db.prepare("SELECT * FROM projects WHERE id=?").get(projectId);
    if (!project || (project.ownerId !== req.user.id && !["reviewer","admin","master_admin"].includes(req.user.role))) return res.status(404).json({ message:"Project not found." });
    if (!project.blockchainProjectRef) return res.json({ status:"NOT_REGISTERED", project });
    const rpcUrl = String(process.env.BLOCKCHAIN_RPC_URL || "").trim();
    const contractAddress = String(process.env.BLOCKCHAIN_CONTRACT_ADDRESS || "").trim();
    const chainId = Number(process.env.BLOCKCHAIN_CHAIN_ID);
    if (!rpcUrl || !/^0x[a-fA-F0-9]{40}$/.test(contractAddress) || !Number.isSafeInteger(chainId)) return res.status(503).json({ message:"Blockchain RPC configuration is incomplete." });
    const chain = Number(BigInt(await require("./blockchain-project-registration").rpcRequest(rpcUrl,"eth_chainId")));
    if (chain !== chainId) return res.status(503).json({ message:"Configured blockchain network does not match." });
    const selector = await require("./blockchain-project-registration").rpcRequest(rpcUrl,"web3_sha3",["0x"+Buffer.from("getProject(bytes32)").toString("hex")]);
    const callData = String(selector).slice(0,10) + project.blockchainProjectRef.slice(2);
    const result = await require("./blockchain-project-registration").rpcRequest(rpcUrl,"eth_call",[{to:contractAddress,data:callData},"latest"]);
    if (!/^0x[0-9a-fA-F]{128,}$/.test(result)) return res.status(502).json({ message:"Contract returned an invalid project record." });
    const tokenId = BigInt("0x"+result.slice(2,66));
    const registered = BigInt("0x"+result.slice(66,130)) === 1n;
    if (!registered) return res.json({ status:"SUBMITTED_NOT_CONFIRMED", project });
    db.prepare("UPDATE projects SET blockchainRegistrationStatus=?,blockchainTokenId=? WHERE id=?").run("CONFIRMED",tokenId.toString(),projectId);
    return res.json({ status:"CONFIRMED", tokenId:tokenId.toString(), project:db.prepare("SELECT * FROM projects WHERE id=?").get(projectId) });
  } catch (error) { return res.status(503).json({ message:error.message || "Unable to read blockchain registration status." }); }
});

app.post("/api/projects/:id/blockchain-verification/prepare", requireAuth, async (req,res) => {
  try {
    const projectId=Number(req.params.id);
    if(!Number.isSafeInteger(projectId)||projectId<=0) return res.status(400).json({message:"Invalid project ID."});
    const prepared=await prepareProjectVerification(db,{actorId:req.user.id,projectId});
    const result=db.prepare("INSERT INTO blockchain_project_lifecycle_intents (projectId,actorId,operation,projectRef,referenceHash,fromAddress,chainId,contractAddress,calldata,payloadHash) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(projectId,req.user.id,prepared.operation,prepared.projectRef,prepared.verificationHash,prepared.from,prepared.chainId,prepared.contractAddress,prepared.data,prepared.payloadHash);
    return res.json({message:"Verification transaction prepared. Review and sign it in MetaMask.",intentId:result.lastInsertRowid,transaction:prepared});
  } catch(error) { return res.status(400).json({message:error.message}); }
});
app.post("/api/projects/:id/blockchain-verification/submitted", requireAuth, async (req,res) => {
  try {
    const projectId=Number(req.params.id);
    if(!Number.isSafeInteger(projectId)||projectId<=0) return res.status(400).json({message:"Invalid project ID."});
    const verified=await verifyLifecycleTransaction(db,{actorId:req.user.id,projectId,transactionHash:req.body.transactionHash,operation:"PROJECT_VERIFICATION"});
    const intent=createTransactionIntent(db,{...verified,projectId,operation:verified.operation});
    const transaction=intent.transaction.status==="PENDING"?transitionTransaction(db,intent.transaction.id,"SUBMITTED",{transactionHash:verified.transactionHash}):intent.transaction;
    db.prepare("UPDATE blockchain_project_lifecycle_intents SET status='SUBMITTED' WHERE id=? AND status='PREPARED'").run(verified.intentId);
    db.prepare("UPDATE projects SET blockchainVerificationStatus='SUBMITTED',blockchainVerificationHash=? WHERE id=?").run(db.prepare("SELECT referenceHash FROM blockchain_project_lifecycle_intents WHERE id=?").get(verified.intentId).referenceHash,projectId);
    return res.status(201).json({message:"Verification transaction submitted and recorded. Project status will change only after a valid confirmed contract event.",transaction});
  } catch(error) { return res.status(400).json({message:error.message}); }
});
app.post("/api/projects/:id/blockchain-issuance/prepare", requireAuth, async (req,res) => {
  try {
    const projectId=Number(req.params.id);
    if(!Number.isSafeInteger(projectId)||projectId<=0) return res.status(400).json({message:"Invalid project ID."});
    const prepared=await prepareCreditIssuance(db,{actorId:req.user.id,projectId,amount:req.body.amount});
    const result=db.prepare("INSERT INTO blockchain_project_lifecycle_intents (projectId,actorId,operation,projectRef,referenceHash,recipient,amount,fromAddress,chainId,contractAddress,calldata,payloadHash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(projectId,req.user.id,prepared.operation,prepared.projectRef,prepared.issuanceRef,prepared.recipient,prepared.amount,prepared.from,prepared.chainId,prepared.contractAddress,prepared.data,prepared.payloadHash);
    return res.json({message:"Credit issuance prepared. Review and sign it in MetaMask.",intentId:result.lastInsertRowid,transaction:prepared});
  } catch(error) { return res.status(400).json({message:error.message}); }
});
app.post("/api/projects/:id/blockchain-issuance/submitted", requireAuth, async (req,res) => {
  try {
    const projectId=Number(req.params.id);
    if(!Number.isSafeInteger(projectId)||projectId<=0) return res.status(400).json({message:"Invalid project ID."});
    const verified=await verifyLifecycleTransaction(db,{actorId:req.user.id,projectId,transactionHash:req.body.transactionHash,operation:"CREDIT_ISSUANCE"});
    const intent=createTransactionIntent(db,{...verified,projectId,operation:verified.operation});
    const transaction=intent.transaction.status==="PENDING"?transitionTransaction(db,intent.transaction.id,"SUBMITTED",{transactionHash:verified.transactionHash}):intent.transaction;
    db.prepare("UPDATE blockchain_project_lifecycle_intents SET status='SUBMITTED' WHERE id=? AND status='PREPARED'").run(verified.intentId);
    const prepared=db.prepare("SELECT referenceHash,recipient,amount FROM blockchain_project_lifecycle_intents WHERE id=?").get(verified.intentId);
    db.prepare("UPDATE projects SET blockchainIssuanceStatus='SUBMITTED',blockchainIssuanceRef=?,blockchainIssuanceRecipient=?,blockchainIssuanceAmount=? WHERE id=?")
      .run(prepared.referenceHash,prepared.recipient,prepared.amount,projectId);
    return res.status(201).json({message:"Issuance transaction submitted and recorded. Credits enter the application ledger only after a valid confirmed CreditsIssued event.",transaction});
  } catch(error) { return res.status(400).json({message:error.message}); }
});

app.post("/api/projects", requireAuth, (req, res) => {
  try {
    const { name, type, location, description, carbonReduction, evidence } = req.body;
    for (const [field, value] of Object.entries({ name, type, location, description, evidence })) {
      if (typeof value !== "string" || !value.trim()) {
        return res.status(400).json({ message: `${field} is required.` });
      }
    }
    const reduction = validPositiveNumber(carbonReduction);
    if (!reduction) return res.status(400).json({ message: "Carbon reduction must be a positive number." });
    const result = db.prepare(`
      INSERT INTO projects (name,type,location,description,carbonReduction,evidence,status,ownerId)
      VALUES (?,?,?,?,?,?,?,?)
    `).run(name.trim(), type.trim(), location.trim(), description.trim(), reduction, evidence.trim(), "Pending Verification", req.user.id);
    res.status(201).json(db.prepare("SELECT * FROM projects WHERE id = ?").get(result.lastInsertRowid));
  } catch (error) {
    return errorResponse(res, error, "Failed to register project.");
  }
});

// Send project information to the standalone Python evidence-screening service.
// A passing result means "ready for human review", never automatic environmental verification.
app.post("/api/projects/:id/assess", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ message: "Invalid project ID." });
  }

  const canReviewAllProjects = ["reviewer", "admin", "master_admin"].includes(req.user.role);
  const project = canReviewAllProjects
    ? db.prepare("SELECT * FROM projects WHERE id = ?").get(id)
    : getOwnedProject(id, req.user.id);
  if (!project) return res.status(404).json({ message: "Project not found." });
  if (project.status !== "Pending Verification") {
    return res.status(400).json({ message: "Only pending projects can be screened." });
  }

  const oracleUrl = process.env.ORACLE_URL || "http://127.0.0.1:8000";
  try {
    const oracleResponse = await fetch(`${oracleUrl}/assess`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        project_id: project.id,
        name: project.name,
        project_type: project.type,
        location: project.location,
        description: project.description,
        carbon_reduction: project.carbonReduction,
        evidence: project.evidence
      }),
      signal: AbortSignal.timeout(10000)
    });

    const result = await oracleResponse.json().catch(() => null);
    if (!oracleResponse.ok || !result) {
      return res.status(502).json({
        message: "The Python evidence-screening service returned an invalid response.",
        oracleStatus: oracleResponse.status
      });
    }

    const requiredFields = ["assessment_id", "assessment_status", "checks"];
    if (!requiredFields.every((field) => Object.prototype.hasOwnProperty.call(result, field))) {
      return res.status(502).json({ message: "The Python service response is missing required assessment fields." });
    }
    if (
      typeof result.assessment_id !== "string" ||
      !["READY_FOR_HUMAN_REVIEW", "NEEDS_MORE_INFORMATION"].includes(result.assessment_status) ||
      !Array.isArray(result.checks)
    ) {
      return res.status(502).json({ message: "The Python service returned an unsupported assessment result." });
    }

    const assessedAt = result.assessed_at || new Date().toISOString();
    const saveAssessment = db.transaction(() => {
      db.prepare(`
        INSERT INTO oracle_assessments
          (projectId, assessmentId, assessmentStatus, responseJson, assessedAt)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, result.assessment_id, result.assessment_status, JSON.stringify(result), assessedAt);

      db.prepare(`
        UPDATE projects
        SET oracleAssessmentStatus = ?, oracleAssessmentId = ?, oracleAssessedAt = ?
        WHERE id = ?
      `).run(result.assessment_status, result.assessment_id, assessedAt, id);
    });
    saveAssessment();

    return res.status(201).json({
      message: "Evidence screening completed. This result does not certify environmental impact.",
      assessment: result
    });
  } catch (error) {
    console.error("Python Oracle request failed:", error);
    const unavailable = error.name === "TimeoutError" || error.name === "AbortError" || error.cause?.code === "ECONNREFUSED";
    return res.status(unavailable ? 503 : 502).json({
      message: unavailable
        ? "Python Oracle is unavailable. Start the Oracle service on port 8000 and try again."
        : "Unable to communicate with the Python evidence-screening service."
    });
  }
});

app.get("/api/projects/:id/assessments", requireAuth, (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid project ID." });
    const canReviewAllProjects = ["reviewer", "admin", "master_admin"].includes(req.user.role);
    const project = canReviewAllProjects
      ? db.prepare("SELECT * FROM projects WHERE id = ?").get(id)
      : getOwnedProject(id, req.user.id);
    if (!project) return res.status(404).json({ message: "Project not found." });
    const records = db.prepare(`
      SELECT assessmentId, assessmentStatus, responseJson, assessedAt
      FROM oracle_assessments
      WHERE projectId = ?
      ORDER BY id DESC
    `).all(id).map((record) => ({
      assessmentId: record.assessmentId,
      assessmentStatus: record.assessmentStatus,
      assessedAt: record.assessedAt,
      assessment: JSON.parse(record.responseJson)
    }));
    return res.json(records);
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch project assessment history.");
  }
});

app.put("/api/projects/:id/verify", requireAuth, requireRole("reviewer", "admin", "master_admin"), (req, res) => { return res.status(410).json({ message: "Project verification now requires the on-chain MetaMask workflow. Use the Prepare Blockchain Verification action." }); /* legacy DB-only transition disabled */
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid project ID." });
    const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
    if (!project) return res.status(404).json({ message: "Project not found." });
    if (project.status !== "Pending Verification") return res.status(400).json({ message: "Project is not awaiting verification." });
    if (project.oracleAssessmentStatus !== "READY_FOR_HUMAN_REVIEW") {
      return res.status(400).json({
        message: "Run the Python evidence screening first. A project must be marked READY_FOR_HUMAN_REVIEW before a human reviewer can approve it."
      });
    }
    db.prepare("UPDATE projects SET status = 'Verified' WHERE id = ?").run(id);
    res.json(db.prepare("SELECT * FROM projects WHERE id = ?").get(id));
  } catch (error) {
    return errorResponse(res, error, "Failed to verify project.");
  }
});

app.put("/api/projects/:id/issue", requireAuth, requireRole("reviewer", "admin", "master_admin"), (req, res) => { return res.status(410).json({ message: "Credit issuance now requires the on-chain MetaMask workflow. Use the Prepare Blockchain Issuance action." }); /* legacy DB-only transition disabled */
  try {
    const id = Number(req.params.id);
    const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid project ID." });
    if (!project) return res.status(404).json({ message: "Project not found." });
    if (project.status !== "Verified") return res.status(400).json({ message: "Only verified projects can issue carbon credits." });
    const credits = validPositiveNumber(req.body.credits ?? project.carbonReduction);
    if (!credits) return res.status(400).json({ message: "Enter a valid credit quantity greater than zero." });
    db.prepare("UPDATE projects SET status = 'Issued', issuedCredits = ? WHERE id = ?").run(credits, id);
    res.json(db.prepare("SELECT * FROM projects WHERE id = ?").get(id));
  } catch (error) {
    return errorResponse(res, error, "Failed to issue carbon credits.");
  }
});

app.put("/api/projects/:id/tokenize", requireAuth, requireRole("reviewer", "admin", "master_admin"), (req, res) => {
  try {
    const id = Number(req.params.id);
    const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid project ID." });
    if (!project) return res.status(404).json({ message: "Project not found." });
    if (project.status !== "Issued") return res.status(400).json({ message: "Credits must be issued before tokenization." });
    if (Number(project.tokenizedCredits) > 0) return res.status(400).json({ message: "Project credits are already tokenized." });
    const credits = Number(project.issuedCredits);
    const pricePerCredit = validPositiveNumber(req.body.pricePerCredit);
    if (!pricePerCredit) return res.status(400).json({ message: "Set a valid initial price per credit." });
    const tokenId = "CC-" + id + "-" + Date.now();
    const transaction = db.transaction(() => {
      db.prepare(`INSERT INTO carbon_credits (projectId,tokenId,totalCredits,availableCredits,pricePerCredit,status) VALUES (?,?,?,?,?,'Available')`)
        .run(id, tokenId, credits, credits, pricePerCredit);
      db.prepare("INSERT INTO credit_price_history (tokenId,oldPrice,newPrice,changedBy,reason) VALUES (?,?,?,?,?)")
        .run(tokenId, 0, pricePerCredit, req.user.id, "Initial administrator-set marketplace price");
      const sellerId = project.ownerId || req.user.id;
      db.prepare("INSERT INTO portfolio (userId,tokenId,creditsOwned,totalSpent) VALUES (?,?,?,0)")
        .run(sellerId, tokenId, credits);
      db.prepare("UPDATE projects SET status = 'Tokenized', tokenizedCredits = ? WHERE id = ?").run(credits, id);
    });
    transaction();
    res.json({ project: db.prepare("SELECT * FROM projects WHERE id = ?").get(id), tokenId, credits, pricePerCredit });
  } catch (error) {
    return errorResponse(res, error, "Failed to tokenize carbon credits.");
  }
});

// ======================================================
// MARKETPLACE AND USER-SPECIFIC PURCHASES
// ======================================================

app.get("/api/marketplace", (req, res) => {
  try {
    res.json(db.prepare(`
      SELECT c.id,c.tokenId,c.totalCredits,c.availableCredits,c.pricePerCredit,c.status,
             p.id AS projectId,p.name,p.type,p.location,p.description
      FROM carbon_credits c JOIN projects p ON p.id = c.projectId
      WHERE c.availableCredits > 0 AND p.status <> 'Cancelled' ORDER BY c.id ASC
    `).all());
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch marketplace.");
  }
});

app.post("/api/marketplace/buy", requireAuth, (req, res) => {
  try {
    const user = req.user;
    const { tokenId } = req.body;
    const quantity = validPositiveNumber(req.body.credits);
    if (!tokenId) return res.status(400).json({ message: "Token ID is required." });
    if (!quantity) return res.status(400).json({ message: "Credit quantity must be positive." });

    const token = db.prepare(`
      SELECT c.*,p.ownerId AS projectOwnerId
      FROM carbon_credits c JOIN projects p ON p.id = c.projectId
      WHERE c.tokenId = ?
    `).get(tokenId);
    if (!token) return res.status(404).json({ message: "Carbon token not found." });
    if (quantity > Number(token.availableCredits)) return res.status(400).json({ message: "Not enough credits available." });

    const sellerId = token.projectOwnerId || db.prepare("SELECT id FROM users WHERE role = 'master_admin' ORDER BY id LIMIT 1").get()?.id;
    if (!sellerId) return res.status(409).json({ message: "This listing has no assigned seller account. Ask an administrator to review the project owner." });
    if (Number(sellerId) === Number(user.id)) return res.status(400).json({ message: "You cannot purchase credits from your own project listing." });

    const totalAmount = quantity * Number(token.pricePerCredit);
    const purchase = db.transaction(() => {
      const sellerHolding = db.prepare("SELECT * FROM portfolio WHERE userId = ? AND tokenId = ?").get(sellerId, tokenId);
      if (!sellerHolding || Number(sellerHolding.creditsOwned) < quantity) {
        throw new Error("Seller inventory is lower than the marketplace balance. Ask an administrator to reconcile this listing.");
      }

      const update = db.prepare(`UPDATE carbon_credits SET availableCredits = availableCredits - ? WHERE tokenId = ? AND availableCredits >= ?`)
        .run(quantity, tokenId, quantity);
      if (update.changes !== 1) throw new Error("Not enough credits available.");

      db.prepare("UPDATE portfolio SET creditsOwned = creditsOwned - ? WHERE id = ?")
        .run(quantity, sellerHolding.id);

      const buyerHolding = db.prepare("SELECT * FROM portfolio WHERE userId = ? AND tokenId = ?").get(user.id, tokenId);
      if (buyerHolding) {
        db.prepare("UPDATE portfolio SET creditsOwned = creditsOwned + ?, totalSpent = totalSpent + ? WHERE id = ?")
          .run(quantity, totalAmount, buyerHolding.id);
      } else {
        db.prepare("INSERT INTO portfolio (userId,tokenId,creditsOwned,totalSpent) VALUES (?,?,?,?)")
          .run(user.id, tokenId, quantity, totalAmount);
      }

      db.prepare("INSERT INTO trades (userId,tokenId,credits,pricePerCredit,totalAmount,type) VALUES (?,?,?,?,?,'SELL')")
        .run(sellerId, tokenId, quantity, token.pricePerCredit, totalAmount);
      db.prepare("INSERT INTO trades (userId,tokenId,credits,pricePerCredit,totalAmount,type) VALUES (?,?,?,?,?,'BUY')")
        .run(user.id, tokenId, quantity, token.pricePerCredit, totalAmount);
    });
    purchase();
    res.json({ message: "Purchase successful. Seller inventory reduced and buyer portfolio credited.", userId: user.id, sellerId, tokenId, creditsPurchased: quantity, pricePerCredit: token.pricePerCredit, totalAmount });
  } catch (error) {
    if (error.message === "Not enough credits available.") return res.status(400).json({ message: error.message });
    return errorResponse(res, error, "Failed to purchase carbon credits.");
  }
});

app.patch("/api/credits/:tokenId/price", requireAuth, requireRole("reviewer", "admin", "master_admin"), (req, res) => {
  try {
    const tokenId = String(req.params.tokenId || "").trim();
    const newPrice = validPositiveNumber(req.body.pricePerCredit);
    const reason = String(req.body.reason || "").trim().slice(0,500) || null;
    if (!newPrice) return res.status(400).json({ message: "Price must be greater than zero." });
    const token = db.prepare("SELECT * FROM carbon_credits WHERE tokenId = ?").get(tokenId);
    if (!token) return res.status(404).json({ message: "Credit token not found." });
    if (Number(token.pricePerCredit) === newPrice) return res.status(400).json({ message: "The new price matches the current price." });
    const update = db.transaction(() => {
      db.prepare("UPDATE carbon_credits SET pricePerCredit = ? WHERE tokenId = ?").run(newPrice, tokenId);
      db.prepare("INSERT INTO credit_price_history (tokenId,oldPrice,newPrice,changedBy,reason) VALUES (?,?,?,?,?)").run(tokenId,token.pricePerCredit,newPrice,req.user.id,reason);
    });
    update();
    return res.json({ message: "Price updated and audit record created.", tokenId, oldPrice: token.pricePerCredit, newPrice });
  } catch (error) { return errorResponse(res,error,"Failed to update credit price."); }
});

app.get("/api/credits/:tokenId/price-history", requireAuth, (req, res) => {
  try {
    const history = db.prepare("SELECT h.*,u.username AS changedByName FROM credit_price_history h JOIN users u ON u.id=h.changedBy WHERE h.tokenId=? ORDER BY h.id DESC").all(String(req.params.tokenId));
    return res.json({ history });
  } catch (error) { return errorResponse(res,error,"Failed to load price history."); }
});
// ======================================================
// USER-SPECIFIC PORTFOLIO AND TRADE HISTORY
// ======================================================

app.get("/api/portfolio", requireAuth, (req, res) => {
  try {
    const user = req.user;
    const holdings = db.prepare(`
      SELECT pf.id,pf.userId,pf.tokenId,pf.creditsOwned,pf.totalSpent,
             c.projectId,p.name,p.type,p.location,c.pricePerCredit
      FROM portfolio pf
      JOIN carbon_credits c ON c.tokenId = pf.tokenId
      JOIN projects p ON p.id = c.projectId
      WHERE pf.userId = ? AND pf.creditsOwned > 0
      ORDER BY pf.id DESC
    `).all(user.id);
    const totals = db.prepare(`
      SELECT COALESCE(SUM(creditsOwned),0) AS totalCredits,
             COALESCE(SUM(totalSpent),0) AS totalSpent
      FROM portfolio WHERE userId = ?
    `).get(user.id);
    res.json({ userId: user.id, username: user.username, holdings, totalCredits: totals.totalCredits, totalSpent: totals.totalSpent });
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch portfolio.");
  }
});

app.get("/api/admin/portfolio", requireAuth, requireRole("reviewer", "admin", "master_admin"), (req, res) => {
  try {
    const holdings = db.prepare(`
      SELECT pf.id,pf.userId,u.username,u.email,pf.tokenId,pf.creditsOwned,pf.totalSpent,
             c.projectId,p.name,p.type,p.location,c.pricePerCredit
      FROM portfolio pf
      JOIN users u ON u.id = pf.userId
      JOIN carbon_credits c ON c.tokenId = pf.tokenId
      JOIN projects p ON p.id = c.projectId
      WHERE pf.creditsOwned > 0
      ORDER BY pf.id DESC
    `).all();
    const totals = db.prepare(`
      SELECT COALESCE(SUM(creditsOwned),0) AS totalCredits,
             COALESCE(SUM(totalSpent),0) AS totalSpent,
             COUNT(DISTINCT userId) AS accountCount
      FROM portfolio WHERE creditsOwned > 0
    `).get();
    return res.json({ holdings, ...totals });
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch platform portfolios.");
  }
});

app.get("/api/trades", requireAuth, (req, res) => {
  try {
    const user = req.user;
    const canViewAll = ["reviewer", "admin", "master_admin"].includes(user.role);
    const trades = db.prepare(`
      SELECT t.*,p.name AS projectName,u.username,u.email
      FROM trades t
      JOIN carbon_credits c ON c.tokenId = t.tokenId
      JOIN projects p ON p.id = c.projectId
      LEFT JOIN users u ON u.id = t.userId
      ${canViewAll ? "" : "WHERE t.userId = ?"}
      ORDER BY t.id DESC
    `).all(...(canViewAll ? [] : [user.id]));
    res.json({ userId: user.id, username: user.username, trades, scope: canViewAll ? "platform" : "personal" });
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch trade history.");
  }
});

// ======================================================
// BUYER-OWNED CREDIT RETIREMENT
// ======================================================

// Retire credits owned by a buyer, not all credits belonging to a project.
// Request body: { userId, tokenId, credits, reason? }
app.post("/api/retirement-requests", requireAuth, (req, res) => {
  try {
    const tokenId = String(req.body.tokenId || "").trim();
    const quantity = validPositiveNumber(req.body.credits);
    const reason = req.body.reason ? String(req.body.reason).trim().slice(0,500) : null;
    if (!tokenId || !quantity) return res.status(400).json({ message: "Token ID and a positive credit quantity are required." });
    const holding = db.prepare("SELECT * FROM portfolio WHERE userId=? AND tokenId=?").get(req.user.id,tokenId);
    if (!holding || Number(holding.creditsOwned)<quantity) return res.status(400).json({ message: "You do not own enough credits to request retirement." });
    const pending = db.prepare("SELECT id FROM retirement_requests WHERE userId=? AND tokenId=? AND status='Pending'").get(req.user.id,tokenId);
    if (pending) return res.status(409).json({ message: "You already have a pending request for this token." });
    const token = db.prepare("SELECT c.*,p.status AS projectStatus FROM carbon_credits c JOIN projects p ON p.id=c.projectId WHERE c.tokenId=?").get(tokenId);
    if (!token || token.projectStatus === "Cancelled") return res.status(404).json({ message: "This project is no longer active." });
    const result = db.prepare("INSERT INTO retirement_requests (userId,tokenId,projectId,credits,reason) VALUES (?,?,?,?,?)").run(req.user.id,tokenId,token.projectId,quantity,reason);
    return res.status(201).json({ message: "Retirement request submitted for admin review.", requestId: result.lastInsertRowid });
  } catch (error) { return errorResponse(res,error,"Failed to submit retirement request."); }
});

app.get("/api/retirement-requests", requireAuth, (req, res) => {
  try {
    const isStaff = ["reviewer","admin","master_admin"].includes(req.user.role);
    const rows = db.prepare("SELECT rr.*,u.username,u.email,p.name AS projectName FROM retirement_requests rr JOIN users u ON u.id=rr.userId JOIN projects p ON p.id=rr.projectId " + (isStaff ? "" : "WHERE rr.userId=? ") + "ORDER BY CASE rr.status WHEN 'Pending' THEN 0 ELSE 1 END,rr.id DESC").all(...(isStaff ? [] : [req.user.id]));
    return res.json({ requests: rows });
  } catch (error) { return errorResponse(res,error,"Failed to load retirement requests."); }
});

app.patch("/api/retirement-requests/:id/review", requireAuth, requireRole("reviewer","admin","master_admin"), (req, res) => {
  try {
    const id = Number(req.params.id);
    const decision = String(req.body.decision || "");
    const note = String(req.body.reviewNote || "").trim().slice(0,500) || null;
    if (!Number.isInteger(id) || id<=0) return res.status(400).json({ message: "Invalid request ID." });
    if (!["approve","reject"].includes(decision)) return res.status(400).json({ message: "Decision must be approve or reject." });
    const request = db.prepare("SELECT * FROM retirement_requests WHERE id=?").get(id);
    if (!request) return res.status(404).json({ message: "Retirement request not found." });
    if (request.status!=="Pending") return res.status(409).json({ message: "This request has already been reviewed." });
    if (decision==="reject") {
      db.prepare("UPDATE retirement_requests SET status='Rejected',reviewedBy=?,reviewNote=?,reviewedAt=CURRENT_TIMESTAMP WHERE id=? AND status='Pending'").run(req.user.id,note,id);
      return res.json({ message: "Retirement request rejected." });
    }
    const holding = db.prepare("SELECT * FROM portfolio WHERE userId=? AND tokenId=?").get(request.userId,request.tokenId);
    if (!holding || Number(holding.creditsOwned)<Number(request.credits)) return res.status(409).json({ message: "Buyer no longer has enough credits to fulfil this request." });
    const retirementReference = "RET-" + request.userId + "-" + Date.now() + "-" + Math.random().toString(36).slice(2,8).toUpperCase();
    const approve = db.transaction(() => {
      const locked = db.prepare("UPDATE retirement_requests SET status='Approved',reviewedBy=?,reviewNote=?,reviewedAt=CURRENT_TIMESTAMP WHERE id=? AND status='Pending'").run(req.user.id,note,id);
      if (locked.changes!==1) throw new Error("This request has already been reviewed.");
      db.prepare("UPDATE portfolio SET creditsOwned=creditsOwned-? WHERE id=?").run(request.credits,holding.id);
      if (Number(holding.creditsOwned)-Number(request.credits)<=0) db.prepare("DELETE FROM portfolio WHERE id=?").run(holding.id);
      db.prepare("INSERT INTO retirements (projectId,userId,tokenId,credits,amount,reason,retirementReference,retiredAt) VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)").run(request.projectId,request.userId,request.tokenId,request.credits,request.credits,request.reason,retirementReference);
      db.prepare("UPDATE projects SET retiredCredits=retiredCredits+? WHERE id=?").run(request.credits,request.projectId);
      const totals = db.prepare("SELECT issuedCredits,retiredCredits FROM projects WHERE id=?").get(request.projectId);
      if (Number(totals.issuedCredits)>0 && Number(totals.retiredCredits)>=Number(totals.issuedCredits)) db.prepare("UPDATE projects SET status='Retired' WHERE id=?").run(request.projectId);
    });
    approve();
    return res.json({ message: "Retirement approved and executed.", retirementReference });
  } catch (error) {
    if (error.message==="This request has already been reviewed.") return res.status(409).json({ message: error.message });
    return errorResponse(res,error,"Failed to review retirement request.");
  }
});

app.post("/api/portfolio/retire", requireAuth, (req, res) => res.status(403).json({ message: "Direct retirement is disabled. Submit a retirement request for administrator approval." }));
// Retirement ledger. Optional ?userId= filters records to one buyer.
app.get("/api/retirements", requireAuth, (req, res) => {
  try {
    const user = req.user;
    const canViewAll = ["reviewer", "admin", "master_admin"].includes(user.role);
    const records = db.prepare(`
      SELECT r.*,u.username,p.name AS projectName
      FROM retirements r
      JOIN users u ON u.id = r.userId
      JOIN projects p ON p.id = r.projectId
      ${canViewAll ? "" : "WHERE r.userId = ?"}
      ORDER BY r.id DESC
    `).all(...(canViewAll ? [] : [user.id]));
    res.json({ userId: user.id, retirements: records, scope: canViewAll ? "platform" : "personal" });
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch retirement records.");
  }
});

// ======================================================
// PROJECT CANCELLATION AND SAFE DELETION
// ======================================================

// Staff cancellation is a soft-delete. It removes the project from active
// listings while preserving every original trade and retirement record.
// Active portfolio balances are cleared with compensating ledger entries.
app.delete("/api/projects/:id", requireAuth, (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid project ID." });
    const isAdmin = ["admin", "master_admin"].includes(req.user.role);
    const project = isAdmin
      ? db.prepare("SELECT * FROM projects WHERE id = ?").get(id)
      : getOwnedProject(id, req.user.id);
    if (!project) return res.status(404).json({ message: "Project not found." });
    if (project.status === "Cancelled") return res.status(409).json({ message: "This project has already been cancelled." });

    if (!isAdmin) {
      const history = db.prepare(`
        SELECT
          (SELECT COUNT(*) FROM trades t JOIN carbon_credits c ON c.tokenId=t.tokenId WHERE c.projectId=?) AS tradeCount,
          (SELECT COUNT(*) FROM retirements WHERE projectId=?) AS retirementCount,
          (SELECT COUNT(*) FROM portfolio pf JOIN carbon_credits c ON c.tokenId=pf.tokenId WHERE c.projectId=? AND pf.creditsOwned>0) AS portfolioCount,
          (SELECT COUNT(*) FROM oracle_assessments WHERE projectId=?) AS assessmentCount,
          (SELECT COUNT(*) FROM retirement_requests WHERE projectId=?) AS retirementRequestCount
      `).get(id,id,id,id,id);
      if (history.tradeCount || history.retirementCount || history.portfolioCount || history.assessmentCount || history.retirementRequestCount) {
        return res.status(409).json({ message: "Projects with review, credit, or transaction history can only be cancelled by an administrator.", history });
      }
      db.prepare("DELETE FROM projects WHERE id=?").run(id);
      return res.json({ message: "Project deleted successfully." });
    }

    const reason = String(req.body.reason || "").trim().slice(0,500);
    if (reason.length < 5) return res.status(400).json({ message: "Provide a cancellation reason of at least 5 characters." });

    const tokens = db.prepare("SELECT tokenId,pricePerCredit FROM carbon_credits WHERE projectId=?").all(id);
    const tradeCount = db.prepare("SELECT COUNT(*) AS count FROM trades WHERE tokenId IN (SELECT tokenId FROM carbon_credits WHERE projectId=?)").get(id).count;
    const retirementCount = db.prepare("SELECT COUNT(*) AS count FROM retirements WHERE projectId=?").get(id).count;
    const portfolioRows = db.prepare(`
      SELECT pf.userId,pf.tokenId,pf.creditsOwned,pf.totalSpent,u.username
      FROM portfolio pf JOIN carbon_credits c ON c.tokenId=pf.tokenId
      JOIN users u ON u.id=pf.userId WHERE c.projectId=? AND (pf.creditsOwned>0 OR pf.totalSpent>0)
    `).all(id);
    const involved = new Map();
    if (project.ownerId) involved.set(Number(project.ownerId), { role: "project owner", username: null });
    for (const row of portfolioRows) involved.set(Number(row.userId), { role: Number(row.userId)===Number(project.ownerId) ? "project owner and holder" : "credit holder", username: row.username });
    const tradeUsers = db.prepare("SELECT DISTINCT userId FROM trades WHERE tokenId IN (SELECT tokenId FROM carbon_credits WHERE projectId=?) AND userId IS NOT NULL").all(id);
    for (const row of tradeUsers) if (!involved.has(Number(row.userId))) involved.set(Number(row.userId), { role: "buyer or seller", username: null });

    const cancel = db.transaction(() => {
      const snapshot = portfolioRows.map(({userId,tokenId,creditsOwned,totalSpent}) => ({userId,tokenId,creditsOwned,totalSpent}));
      for (const row of portfolioRows) {
        // This compensating entry reverses the active balance, not immutable
        // retirement records. No real-money payment processor exists.
        db.prepare("INSERT INTO trades (userId,tokenId,credits,pricePerCredit,totalAmount,type) VALUES (?,?,?,?,?,'PROJECT_CANCELLATION_REVERSAL')")
          .run(row.userId,row.tokenId,-Number(row.creditsOwned),Number(tokens.find(t=>t.tokenId===row.tokenId)?.pricePerCredit||0),-Number(row.totalSpent||0));
        db.prepare("UPDATE portfolio SET creditsOwned=0,totalSpent=0 WHERE userId=? AND tokenId=?").run(row.userId,row.tokenId);
      }
      for (const token of tokens) {
        db.prepare("UPDATE carbon_credits SET availableCredits=0,status='Cancelled' WHERE tokenId=?").run(token.tokenId);
      }
      db.prepare("UPDATE retirement_requests SET status='Cancelled',reviewedBy=?,reviewNote=?,reviewedAt=CURRENT_TIMESTAMP WHERE projectId=? AND status='Pending'")
        .run(req.user.id,reason,id);
      db.prepare("UPDATE projects SET status='Cancelled',cancelledAt=CURRENT_TIMESTAMP,cancelledBy=?,cancellationReason=? WHERE id=?")
        .run(req.user.id,reason,id);
      db.prepare("INSERT INTO project_cancellation_audit (projectId,cancelledBy,reason,portfolioSnapshotJson,tradeCount,retirementCount) VALUES (?,?,?,?,?,?)")
        .run(id,req.user.id,reason,JSON.stringify(snapshot),tradeCount,retirementCount);
      for (const [userId, details] of involved.entries()) {
        db.prepare("INSERT INTO notifications (userId,projectId,type,title,message) VALUES (?,?,?,?,?)")
          .run(userId,id,"PROJECT_CANCELLED","Project cancelled: "+project.name,
            "An administrator cancelled this project. Any active credits associated with it were removed from your portfolio and a reversal entry was added to your transaction history. Existing completed retirement records remain permanent. Reason: "+reason+" No real-money payment was processed by this prototype.");
      }
    });
    cancel();
    return res.json({
      message: "Project cancelled. Marketplace availability was removed, active holder balances were reversed, and affected accounts were notified. Completed retirement records remain permanent.",
      projectId:id, notifiedAccounts:involved.size, tradeCount, retirementCount
    });
  } catch (error) {
    return errorResponse(res,error,"Failed to cancel project and reverse its active credit balances.");
  }
});

// User notifications, including project-cancellation and balance-reversal notices.
app.get("/api/notifications", requireAuth, (req,res) => {
  try {
    const notifications=db.prepare("SELECT * FROM notifications WHERE userId=? ORDER BY id DESC LIMIT 100").all(req.user.id);
    const unread=db.prepare("SELECT COUNT(*) AS count FROM notifications WHERE userId=? AND isRead=0").get(req.user.id).count;
    return res.json({notifications,unread});
  } catch(error) { return errorResponse(res,error,"Failed to load notifications."); }
});
app.patch("/api/notifications/:id/read", requireAuth, (req,res) => {
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<=0) return res.status(400).json({message:"Invalid notification ID."});
  const result=db.prepare("UPDATE notifications SET isRead=1 WHERE id=? AND userId=?").run(id,req.user.id);
  if(!result.changes) return res.status(404).json({message:"Notification not found."});
  return res.json({message:"Notification marked as read."});
});

app.get("/api/admin/project-cancellations", requireAuth, requireRole("admin","master_admin"), (req,res) => {
  try {
    const records=db.prepare(`
      SELECT a.*,p.name AS projectName,u.username AS cancelledByUsername
      FROM project_cancellation_audit a
      JOIN projects p ON p.id=a.projectId
      JOIN users u ON u.id=a.cancelledBy
      ORDER BY a.id DESC
    `).all();
    return res.json({cancellations:records});
  } catch(error) { return errorResponse(res,error,"Failed to load project cancellation audit."); }
});

// NOTE: The unsafe project-wide retirement endpoint has deliberately been removed.
// Use POST /api/portfolio/retire to retire only the signed-in buyer's holdings.


// MASTER ADMIN DATABASE CONTROL CENTRE
const DATABASE_BACKUP_DIR = path.join(__dirname, "backups");
const RESET_CATEGORIES = {
  projectData:{label:"Projects, credits and evidence",tables:["retirement_requests","retirements","project_admin_audit","project_cancellation_audit","oracle_assessments","credit_price_history","trades","portfolio","carbon_credits","projects"],description:"Removes projects and all linked credits, holdings, trades, retirement records, assessments, price history and project audit history."},
  trading:{label:"Trading and portfolios",tables:["trades","portfolio"],description:"Clears transaction history and current portfolio balances. Projects and issued credits remain."},
  retirements:{label:"Retirement requests and records",tables:["retirement_requests","retirements"],description:"Clears pending requests and completed retirement history."},
  notifications:{label:"Notifications",tables:["notifications"],description:"Clears in-app notifications for all accounts."},
  audit:{label:"Project audit logs",tables:["project_admin_audit","project_cancellation_audit"],description:"Clears project edit and cancellation audit history."},
  assessments:{label:"Oracle assessments",tables:["oracle_assessments"],description:"Clears preliminary evidence-screening results."},
  priceHistory:{label:"Credit price history",tables:["credit_price_history"],description:"Clears credit price-change history."},
  otherAccounts:{label:"Other user accounts",tables:["sessions","retirement_requests","retirements","credit_price_history","project_admin_audit","project_cancellation_audit","notifications","trades","portfolio"],description:"Deletes all registered accounts except the current Master Admin, logs out other users and removes their personal activity. Projects and credits remain, with project ownership cleared."}
};
function countResetTables(names){const out={};for(const name of [...new Set(names)])out[name]=db.prepare('SELECT COUNT(*) AS count FROM "'+name+'"').get().count;return out;}
function expandResetCategories(selected){const names=new Set();for(const key of selected){if(!RESET_CATEGORIES[key])throw new Error("Unknown cleanup category: "+key);RESET_CATEGORIES[key].tables.forEach(name=>names.add(name));}return [...names];}

function getLegacyDemoBuyer(){return db.prepare("SELECT id, username FROM users WHERE username='Demo Buyer' AND email IS NULL LIMIT 1").get()||null;}
function getLegacyDemoReferences(userId){return {
 sessions:db.prepare("SELECT COUNT(*) AS count FROM sessions WHERE userId=?").get(userId).count,
 portfolio:db.prepare("SELECT COUNT(*) AS count FROM portfolio WHERE userId=?").get(userId).count,
 trades:db.prepare("SELECT COUNT(*) AS count FROM trades WHERE userId=?").get(userId).count,
 retirements:db.prepare("SELECT COUNT(*) AS count FROM retirements WHERE userId=?").get(userId).count,
 retirement_requests:db.prepare("SELECT COUNT(*) AS count FROM retirement_requests WHERE userId=?").get(userId).count,
 notifications:db.prepare("SELECT COUNT(*) AS count FROM notifications WHERE userId=?").get(userId).count,
 price_history:db.prepare("SELECT COUNT(*) AS count FROM credit_price_history WHERE changedBy=?").get(userId).count,
 project_admin_audit:db.prepare("SELECT COUNT(*) AS count FROM project_admin_audit WHERE adminId=?").get(userId).count,
 project_cancellation_audit:db.prepare("SELECT COUNT(*) AS count FROM project_cancellation_audit WHERE cancelledBy=?").get(userId).count,
 owned_projects:db.prepare("SELECT COUNT(*) AS count FROM projects WHERE ownerId=?").get(userId).count,
 cancelled_projects:db.prepare("SELECT COUNT(*) AS count FROM projects WHERE cancelledBy=?").get(userId).count
};}
app.get("/api/master-admin/database/legacy-demo",requireAuth,requireMasterAdminRoot,(req,res)=>{
 const account=getLegacyDemoBuyer();if(!account)return res.json({account:null,references:null});
 res.json({account,references:getLegacyDemoReferences(account.id)});
});
app.delete("/api/master-admin/database/legacy-demo",requireAuth,requireMasterAdminRoot,async(req,res)=>{
 try{
  if(String(req.body.confirmation||"")!=="REMOVE DEMO BUYER")return res.status(400).json({message:"Confirmation phrase does not match."});
  const account=getLegacyDemoBuyer();if(!account)return res.status(404).json({message:"Legacy Demo Buyer account was not found."});
  if(account.id===req.user.id)return res.status(403).json({message:"The active Master Admin account cannot be removed."});
  const refs=getLegacyDemoReferences(account.id);fs.mkdirSync(DATABASE_BACKUP_DIR,{recursive:true});
  const backupFile="carbonchain-before-demo-account-removal-"+new Date().toISOString().replace(/[:.]/g,"-")+".db";
  await db.backup(path.join(DATABASE_BACKUP_DIR,backupFile));
  db.transaction(()=>{
   db.prepare("DELETE FROM sessions WHERE userId=?").run(account.id);
   db.prepare("DELETE FROM retirement_requests WHERE userId=?").run(account.id);
   db.prepare("DELETE FROM retirements WHERE userId=?").run(account.id);
   db.prepare("DELETE FROM project_admin_audit WHERE adminId=?").run(account.id);
   db.prepare("DELETE FROM project_cancellation_audit WHERE cancelledBy=?").run(account.id);
   db.prepare("DELETE FROM credit_price_history WHERE changedBy=?").run(account.id);
   db.prepare("DELETE FROM notifications WHERE userId=?").run(account.id);
   db.prepare("DELETE FROM trades WHERE userId=?").run(account.id);
   db.prepare("DELETE FROM portfolio WHERE userId=?").run(account.id);
   db.prepare("UPDATE projects SET ownerId=NULL WHERE ownerId=?").run(account.id);
   db.prepare("UPDATE projects SET cancelledBy=NULL WHERE cancelledBy=?").run(account.id);
   const deleted=db.prepare("DELETE FROM users WHERE id=? AND username='Demo Buyer' AND email IS NULL").run(account.id);
   if(deleted.changes!==1)throw new Error("Legacy Demo Buyer record changed. Removal cancelled.");
   db.prepare("INSERT INTO data_reset_audit (performedBy,mode,deletedCountsJson,backupFile) VALUES (?,?,?,?)").run(req.user.id,"remove_legacy_demo_buyer",JSON.stringify(refs),backupFile);
  })();
  res.json({message:"Legacy Demo Buyer account removed. Master Admin account and application code preserved.",backupFile,removedReferences:refs});
 }catch(error){console.error(error);return errorResponse(res,error,"Could not remove the legacy demo account. Changes were rolled back.");}
});

app.get("/api/master-admin/database/overview",requireAuth,requireMasterAdminRoot,(req,res)=>{try{const tables=["users","projects","carbon_credits","portfolio","trades","retirement_requests","retirements","notifications","oracle_assessments","project_admin_audit","project_cancellation_audit","credit_price_history","sessions","data_reset_audit","blockchain_transactions","blockchain_role_delegations","blockchain_governance_audit","master_admin_guard","wallet_accounts","wallet_link_challenges","wallet_governance_audit","master_admin_wallet_guard"];const counts=countResetTables(tables);const backups=fs.existsSync(DATABASE_BACKUP_DIR)?fs.readdirSync(DATABASE_BACKUP_DIR).filter(n=>/^carbonchain-.*\.db$/.test(n)).sort().reverse().slice(0,20):[];res.json({counts,categories:Object.entries(RESET_CATEGORIES).map(([key,value])=>({key,label:value.label,description:value.description})),backups});}catch(error){return errorResponse(res,error,"Failed to read database overview.");}});
app.post("/api/master-admin/database/preview",requireAuth,requireMasterAdminRoot,(req,res)=>{try{const selected=Array.isArray(req.body.categories)?req.body.categories:[];if(!selected.length)return res.status(400).json({message:"Select at least one data category."});const counts=countResetTables(expandResetCategories(selected));res.json({selected,counts,totalRows:Object.values(counts).reduce((sum,value)=>sum+Number(value||0),0)});}catch(error){res.status(400).json({message:error.message});}});
app.post("/api/master-admin/database/cleanup",requireAuth,requireMasterAdminRoot,async(req,res)=>{try{const selected=Array.isArray(req.body.categories)?req.body.categories:[];if(!selected.length)return res.status(400).json({message:"Select at least one data category."});if(String(req.body.confirmation||"")!=="DELETE SELECTED DATA")return res.status(400).json({message:"Confirmation phrase does not match."});const tables=expandResetCategories(selected);fs.mkdirSync(DATABASE_BACKUP_DIR,{recursive:true});const backupFile="carbonchain-"+new Date().toISOString().replace(/[:.]/g,"-")+".db";await db.backup(path.join(DATABASE_BACKUP_DIR,backupFile));const result=db.transaction(()=>{const before=countResetTables(tables);const order=["sessions","retirement_requests","retirements","project_admin_audit","project_cancellation_audit","oracle_assessments","credit_price_history","notifications","trades","portfolio","carbon_credits","projects"];for(const table of order)if(tables.includes(table)){if(table==="sessions"&&selected.includes("otherAccounts"))db.prepare("DELETE FROM sessions WHERE userId<>?").run(req.user.id);else db.prepare('DELETE FROM "'+table+'"').run();}if(selected.includes("otherAccounts")){db.prepare("UPDATE projects SET ownerId=NULL, cancelledBy=NULL WHERE ownerId<>? OR ownerId IS NULL OR cancelledBy<>?").run(req.user.id,req.user.id);db.prepare("DELETE FROM users WHERE id<>? AND email IS NOT NULL").run(req.user.id);}const sequenceTables=tables.filter(name=>["trades","portfolio","retirement_requests","retirements","notifications","oracle_assessments","project_admin_audit","project_cancellation_audit","credit_price_history","carbon_credits","projects"].includes(name));if(sequenceTables.length)db.prepare("DELETE FROM sqlite_sequence WHERE name IN ("+sequenceTables.map(()=>"?").join(",")+")").run(...sequenceTables);const after=countResetTables(tables);db.prepare("INSERT INTO data_reset_audit (performedBy,mode,deletedCountsJson,backupFile) VALUES (?,?,?,?)").run(req.user.id,selected.join(","),JSON.stringify(before),backupFile);return{before,after};})();res.json({message:"Selected database data was cleared successfully. Application code and database structure were not changed.",backupFile,deletedCounts:result.before,remainingCounts:result.after});}catch(error){console.error("Database cleanup failed:",error);return errorResponse(res,error,"Database cleanup failed. The database transaction was rolled back.");}});
app.get("/api/master-admin/database/backups/:name",requireAuth,requireMasterAdminRoot,(req,res)=>{const name=path.basename(String(req.params.name||""));if(name!==req.params.name||!/^carbonchain-.*\.db$/.test(name))return res.status(400).json({message:"Invalid backup filename."});const backupPath=path.join(DATABASE_BACKUP_DIR,name);if(!fs.existsSync(backupPath))return res.status(404).json({message:"Backup not found."});res.download(backupPath,name);});

// ======================================================
// START SERVER
// ======================================================

app.listen(PORT, () => {
  console.log(`CarbonChain API running at http://localhost:${PORT}`);
  console.log("SQLite database connected.");
});
