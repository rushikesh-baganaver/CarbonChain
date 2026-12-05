const PERMISSIONS = Object.freeze([
  "PROJECT_REGISTER",
  "PROJECT_VERIFY",
  "CREDIT_ISSUE",
  "CREDIT_TRANSFER",
  "CREDIT_RETIRE",
  "PROJECT_DEACTIVATE",
  "CONTRACT_PAUSE",
  "CONTRACT_UNPAUSE",
  "VIEW_TRANSACTIONS"
]);

function createBlockchainGovernanceTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS blockchain_role_delegations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL,
      permission TEXT NOT NULL,
      grantedBy INTEGER,
      grantedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      revokedBy INTEGER,
      revokedAt TEXT,
      UNIQUE(userId, permission),
      FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY(grantedBy) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY(revokedBy) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_blockchain_delegations_active
      ON blockchain_role_delegations(userId, permission, revokedAt);
    CREATE TABLE IF NOT EXISTS blockchain_governance_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actorId INTEGER,
      targetUserId INTEGER,
      action TEXT NOT NULL,
      permission TEXT,
      detailsJson TEXT NOT NULL DEFAULT '{}',
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(actorId) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY(targetUserId) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS master_admin_guard (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      rootUserId INTEGER NOT NULL UNIQUE,
      establishedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(rootUserId) REFERENCES users(id)
    );
  `);
}

function establishMasterAdminRoot(db) {
  const existing = db.prepare("SELECT rootUserId FROM master_admin_guard WHERE id = 1").get();
  if (existing) {
    const root = db.prepare("SELECT id, role, email FROM users WHERE id = ?").get(existing.rootUserId);
    if (!root || root.role !== "master_admin" || !root.email) {
      throw new Error("Master Admin root account integrity check failed. Startup halted to protect system authority.");
    }
    const additionalRoots = db.prepare("SELECT id FROM users WHERE role = 'master_admin' AND email IS NOT NULL AND id <> ?").all(existing.rootUserId);
    if (additionalRoots.length) {
      throw new Error("Multiple Master Admin accounts detected. Startup halted because CarbonChain permits exactly one root authority.");
    }
    return root;
  }
  const roots = db.prepare("SELECT id, role, email FROM users WHERE role = 'master_admin' AND email IS NOT NULL ORDER BY id ASC").all();
  if (roots.length > 1) {
    throw new Error("Multiple Master Admin accounts detected. Startup halted because CarbonChain permits exactly one root authority.");
  }
  const root = roots[0] || null;
  if (!root) return null;
  db.prepare("INSERT INTO master_admin_guard (id, rootUserId) VALUES (1, ?)").run(root.id);
  return root;
}

function isMasterAdminRoot(db, userId) {
  const root = db.prepare("SELECT rootUserId FROM master_admin_guard WHERE id = 1").get();
  return Boolean(root && Number(root.rootUserId) === Number(userId));
}

function listDelegations(db) {
  return db.prepare(`
    SELECT d.id, d.userId, u.username, u.email, u.role, d.permission,
      d.grantedBy, g.username AS grantedByName, d.grantedAt, d.revokedBy,
      d.revokedAt, r.username AS revokedByName
    FROM blockchain_role_delegations d
    JOIN users u ON u.id = d.userId
    JOIN users g ON g.id = d.grantedBy
    LEFT JOIN users r ON r.id = d.revokedBy
    ORDER BY d.revokedAt IS NULL DESC, d.grantedAt DESC, d.id DESC
  `).all();
}

function grantDelegation(db, { actorId, userId, permission }) {
  const normalized = String(permission || "").trim().toUpperCase();
  if (!PERMISSIONS.includes(normalized)) {
    const error = new Error("Unsupported blockchain permission.");
    error.code = "INVALID_PERMISSION";
    throw error;
  }
  const target = db.prepare("SELECT id, username, role FROM users WHERE id = ? AND email IS NOT NULL").get(Number(userId));
  if (!target) {
    const error = new Error("Account not found.");
    error.code = "NOT_FOUND";
    throw error;
  }
  if (!["admin", "reviewer"].includes(target.role)) {
    const error = new Error("Blockchain permissions can only be delegated to Admins or Reviewers.");
    error.code = "INVALID_TARGET_ROLE";
    throw error;
  }
  const existing = db.prepare("SELECT * FROM blockchain_role_delegations WHERE userId = ? AND permission = ?").get(target.id, normalized);
  if (existing && !existing.revokedAt) return { delegation: existing, created: false };
  if (existing) {
    db.prepare(`
      UPDATE blockchain_role_delegations
      SET grantedBy = ?, grantedAt = CURRENT_TIMESTAMP, revokedBy = NULL, revokedAt = NULL
      WHERE id = ?
    `).run(Number(actorId), existing.id);
  } else {
    db.prepare("INSERT INTO blockchain_role_delegations (userId, permission, grantedBy) VALUES (?, ?, ?)").run(target.id, normalized, Number(actorId));
  }
  db.prepare("INSERT INTO blockchain_governance_audit (actorId,targetUserId,action,permission,detailsJson) VALUES (?,?,?,?,?)")
    .run(Number(actorId), target.id, "PERMISSION_GRANTED", normalized, JSON.stringify({ targetRole: target.role }));
  return {
    delegation: db.prepare("SELECT * FROM blockchain_role_delegations WHERE userId = ? AND permission = ?").get(target.id, normalized),
    created: true
  };
}

function revokeDelegation(db, { actorId, delegationId }) {
  const delegation = db.prepare("SELECT * FROM blockchain_role_delegations WHERE id = ?").get(Number(delegationId));
  if (!delegation) {
    const error = new Error("Delegation not found.");
    error.code = "NOT_FOUND";
    throw error;
  }
  if (delegation.revokedAt) return { delegation, revoked: false };
  db.prepare("UPDATE blockchain_role_delegations SET revokedBy = ?, revokedAt = CURRENT_TIMESTAMP WHERE id = ? AND revokedAt IS NULL")
    .run(Number(actorId), delegation.id);
  db.prepare("INSERT INTO blockchain_governance_audit (actorId,targetUserId,action,permission,detailsJson) VALUES (?,?,?,?,?)")
    .run(Number(actorId), delegation.userId, "PERMISSION_REVOKED", delegation.permission, JSON.stringify({ delegationId: delegation.id }));
  return { delegation: db.prepare("SELECT * FROM blockchain_role_delegations WHERE id = ?").get(delegation.id), revoked: true };
}

function hasBlockchainPermission(db, userId, permission) {
  if (isMasterAdminRoot(db, userId)) return true;
  return Boolean(db.prepare(`
    SELECT 1 FROM blockchain_role_delegations d
    JOIN users u ON u.id = d.userId
    WHERE d.userId = ? AND d.permission = ? AND d.revokedAt IS NULL
      AND u.role IN ('admin', 'reviewer')
    LIMIT 1
  `).get(Number(userId), String(permission).toUpperCase()));
}

module.exports = {
  PERMISSIONS,
  createBlockchainGovernanceTables,
  establishMasterAdminRoot,
  isMasterAdminRoot,
  listDelegations,
  grantDelegation,
  revokeDelegation,
  hasBlockchainPermission
};
