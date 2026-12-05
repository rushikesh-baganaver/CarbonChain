const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const {
  PERMISSIONS,
  createBlockchainGovernanceTables,
  establishMasterAdminRoot,
  isMasterAdminRoot,
  listDelegations,
  grantDelegation,
  revokeDelegation,
  hasBlockchainPermission
} = require("../blockchain-governance");

function setup() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL,
      email TEXT,
      role TEXT NOT NULL
    );
    INSERT INTO users VALUES (1,'root','root@example.test','master_admin');
    INSERT INTO users VALUES (2,'admin','admin@example.test','admin');
    INSERT INTO users VALUES (3,'reviewer','reviewer@example.test','reviewer');
    INSERT INTO users VALUES (4,'member','member@example.test','user');
  `);
  createBlockchainGovernanceTables(db);
  establishMasterAdminRoot(db);
  return db;
}

test("establishes one immutable Master Admin root", () => {
  const db = setup();
  assert.equal(isMasterAdminRoot(db, 1), true);
  assert.equal(isMasterAdminRoot(db, 2), false);
  assert.throws(() => {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = 1").run();
    establishMasterAdminRoot(db);
  }, /integrity check failed/);
  db.close();
});

test("halts startup when more than one Master Admin root is present", () => {
  const db = setup();
  db.prepare("INSERT INTO users VALUES (5,'rogue-root','rogue@example.test','master_admin')").run();
  assert.throws(() => establishMasterAdminRoot(db), /Multiple Master Admin accounts/);
  db.close();
});

test("Master Admin has every blockchain permission without a delegation", () => {
  const db = setup();
  for (const permission of PERMISSIONS) assert.equal(hasBlockchainPermission(db, 1, permission), true);
  assert.equal(hasBlockchainPermission(db, 2, "CREDIT_ISSUE"), false);
  db.close();
});

test("Master Admin can delegate individual permissions to admins and reviewers", () => {
  const db = setup();
  const grant = grantDelegation(db, { actorId: 1, userId: 2, permission: "CREDIT_ISSUE" });
  assert.equal(grant.created, true);
  assert.equal(hasBlockchainPermission(db, 2, "CREDIT_ISSUE"), true);
  assert.equal(hasBlockchainPermission(db, 2, "CREDIT_RETIRE"), false);

  grantDelegation(db, { actorId: 1, userId: 3, permission: "PROJECT_VERIFY" });
  assert.equal(hasBlockchainPermission(db, 3, "PROJECT_VERIFY"), true);
  assert.equal(listDelegations(db).length, 2);
  db.close();
});

test("rejects delegation to ordinary users and unsupported permissions", () => {
  const db = setup();
  assert.throws(() => grantDelegation(db, { actorId: 1, userId: 4, permission: "CREDIT_ISSUE" }), error => error.code === "INVALID_TARGET_ROLE");
  assert.throws(() => grantDelegation(db, { actorId: 1, userId: 2, permission: "MANAGE_MASTER_ADMIN" }), error => error.code === "INVALID_PERMISSION");
  db.close();
});

test("revocation immediately removes the delegated permission and is audited", () => {
  const db = setup();
  const grant = grantDelegation(db, { actorId: 1, userId: 2, permission: "CREDIT_ISSUE" });
  const result = revokeDelegation(db, { actorId: 1, delegationId: grant.delegation.id });
  assert.equal(result.revoked, true);
  assert.equal(hasBlockchainPermission(db, 2, "CREDIT_ISSUE"), false);
  const audit = db.prepare("SELECT action, permission FROM blockchain_governance_audit ORDER BY id").all();
  assert.deepEqual(audit.map(x => x.action), ["PERMISSION_GRANTED", "PERMISSION_REVOKED"]);
  db.close();
});

test("regrant reactivates the existing delegation record instead of duplicating it", () => {
  const db = setup();
  const first = grantDelegation(db, { actorId: 1, userId: 2, permission: "CREDIT_ISSUE" });
  revokeDelegation(db, { actorId: 1, delegationId: first.delegation.id });
  const second = grantDelegation(db, { actorId: 1, userId: 2, permission: "CREDIT_ISSUE" });
  assert.equal(second.delegation.id, first.delegation.id);
  assert.equal(second.created, true);
  assert.equal(hasBlockchainPermission(db, 2, "CREDIT_ISSUE"), true);
  db.close();
});

test("demotion or account deletion removes effective delegated authority", () => {
  const db = setup();
  grantDelegation(db, { actorId: 1, userId: 2, permission: "CREDIT_ISSUE" });
  db.prepare("UPDATE users SET role='user' WHERE id=2").run();
  assert.equal(hasBlockchainPermission(db, 2, "CREDIT_ISSUE"), false);
  db.prepare("DELETE FROM users WHERE id=2").run();
  assert.equal(listDelegations(db).length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM blockchain_governance_audit").get().count, 1);
  db.close();
});
