const path = require("node:path");
const Database = require("better-sqlite3");

function provisionMasterAdmin(db, email) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error("A valid registered account email is required.");
  }
  return db.transaction(() => {
    const existing = db.prepare("SELECT id, username, email, role FROM users WHERE email = ?").get(normalizedEmail);
    if (!existing) throw new Error("No registered account matches that email. Create the account first, then run provisioning.");
    const root = db.prepare("SELECT id FROM users WHERE role = 'master_admin' LIMIT 1").get();
    if (root) throw new Error("A Master Admin already exists. Root replacement requires a separately reviewed recovery procedure.");
    db.prepare("UPDATE users SET role = 'master_admin' WHERE id = ?").run(existing.id);
    return db.prepare("SELECT id, username, email, role FROM users WHERE id = ?").get(existing.id);
  })();
}

if (require.main === module) {
  const [email, databasePathOrConfirmation, maybeConfirmation] = process.argv.slice(2);
  const databasePath = databasePathOrConfirmation === "--confirm" ? null : databasePathOrConfirmation;
  const confirmation = databasePathOrConfirmation === "--confirm" ? databasePathOrConfirmation : maybeConfirmation;
  if (!email || confirmation !== "--confirm") {
    console.error("Usage: node scripts/provision-master-admin.js <registered-email> [database-path] --confirm");
    process.exitCode = 2;
  } else {
    const resolvedPath = path.resolve(databasePath || "carbonchain.db");
    const db = new Database(resolvedPath);
    try {
      const user = provisionMasterAdmin(db, email);
      console.log("Master Admin provisioned:", user.email, "(user id:", user.id + ")");
      console.log("Database:", resolvedPath);
      console.log("This command does not configure or activate blockchain operations.");
    } catch (error) {
      console.error("Master Admin provisioning failed:", error.message);
      process.exitCode = 1;
    } finally {
      db.close();
    }
  }
}

module.exports = { provisionMasterAdmin };
