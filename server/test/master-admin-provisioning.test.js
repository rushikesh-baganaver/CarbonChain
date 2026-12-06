const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { provisionMasterAdmin } = require("../scripts/provision-master-admin");

function fixture() {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, email TEXT, role TEXT)");
  db.prepare("INSERT INTO users VALUES (1, 'First User', 'first@example.test', 'user')").run();
  db.prepare("INSERT INTO users VALUES (2, 'Second User', 'second@example.test', 'user')").run();
  return db;
}

test("explicit provisioning promotes only the selected registered account", () => {
  const db = fixture();
  try {
    const result = provisionMasterAdmin(db, " SECOND@example.test ");
    assert.equal(result.id, 2);
    assert.equal(result.role, "master_admin");
    assert.equal(db.prepare("SELECT role FROM users WHERE id=1").get().role, "user");
  } finally { db.close(); }
});

test("provisioning refuses to replace an existing Master Admin", () => {
  const db = fixture();
  try {
    provisionMasterAdmin(db, "first@example.test");
    assert.throws(() => provisionMasterAdmin(db, "second@example.test"), /already exists/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='master_admin'").get().n, 1);
  } finally { db.close(); }
});

test("provisioning refuses unknown accounts and invalid email addresses", () => {
  const db = fixture();
  try {
    assert.throws(() => provisionMasterAdmin(db, "missing@example.test"), /No registered account/);
    assert.throws(() => provisionMasterAdmin(db, "not-an-email"), /valid registered account email/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='master_admin'").get().n, 0);
  } finally { db.close(); }
});
