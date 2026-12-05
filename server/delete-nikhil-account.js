const Database = require("better-sqlite3");
const readline = require("readline");

const db = new Database("carbonchain.db");
db.pragma("foreign_keys = ON");

const matches = db.prepare(
  "SELECT id, username, email, role FROM users WHERE username = ? COLLATE NOCASE AND email IS NOT NULL"
).all("Nikhil");

if (matches.length === 0) {
  console.log('No registered account named "Nikhil" was found. Nothing was changed.');
  db.close();
  process.exit(0);
}

if (matches.length > 1) {
  console.error('More than one registered account is named "Nikhil". No account was changed. Resolve the duplicate manually.');
  db.close();
  process.exit(1);
}

const account = matches[0];
if (account.role === "master_admin") {
  console.error("Refusing to delete the master administrator account.");
  db.close();
  process.exit(1);
}

console.log("Account selected for deletion:");
console.log(`Name: ${account.username}`);
console.log(`Email: ${account.email}`);
console.log(`Role: ${account.role}`);
console.log("");
console.log("The account and its active sessions will be deleted.");
console.log("Its projects and transaction/retirement history will be preserved for transfer to the first new account.");

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question('To confirm, type DELETE NIKHIL: ', (answer) => {
  rl.close();
  if (answer !== "DELETE NIKHIL") {
    console.log("Confirmation did not match. Nothing was changed.");
    db.close();
    process.exit(0);
  }

  try {
    const removeAccount = db.transaction(() => {
      db.prepare("DELETE FROM sessions WHERE userId = ?").run(account.id);
      db.prepare("UPDATE projects SET ownerId = NULL WHERE ownerId = ?").run(account.id);

      const legacyBuyer = db.prepare("SELECT id FROM users WHERE id = 1 AND email IS NULL").get();
      if (legacyBuyer) {
        db.prepare("UPDATE portfolio SET userId = ? WHERE userId = ?").run(legacyBuyer.id, account.id);
        db.prepare("UPDATE trades SET userId = ? WHERE userId = ?").run(legacyBuyer.id, account.id);
        db.prepare("UPDATE retirements SET userId = ? WHERE userId = ?").run(legacyBuyer.id, account.id);
      } else {
        const hasHistory = ["portfolio", "trades", "retirements"].some((table) =>
          db.prepare(`SELECT 1 FROM ${table} WHERE userId = ? LIMIT 1`).get(account.id)
        );
        if (hasHistory) throw new Error("Legacy buyer account is missing; refusing to delete an account with financial history.");
      }

      db.prepare("DELETE FROM users WHERE id = ?").run(account.id);
      const firstRemainingAccount = db.prepare("SELECT id FROM users WHERE email IS NOT NULL ORDER BY id ASC LIMIT 1").get();
      if (firstRemainingAccount) db.prepare("UPDATE users SET role = ? WHERE id = ?").run("master_admin", firstRemainingAccount.id);
    });

    removeAccount();
    console.log('The "Nikhil" account has been deleted. Existing project and buyer history has been preserved.');
    console.log("The earliest remaining registered account, if one exists, is now the master administrator. If no registered accounts remain, the next account registered will become the master administrator.");
  } catch (error) {
    console.error("Account deletion failed; the transaction was rolled back:", error.message);
    process.exitCode = 1;
  } finally {
    db.close();
  }
});
