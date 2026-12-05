"use strict";

// Run from the server directory after stopping the CarbonChain backend:
//   node scripts/reset-data.js
//
// This script backs up carbonchain.db, then clears project/trading data while
// preserving user accounts, roles, password hashes, and active login sessions.

const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const workingDirectory = process.cwd();
if (path.basename(workingDirectory).toLowerCase() !== "server") {
  console.error("Run this script from the CarbonChain server directory.");
  process.exit(1);
}

const databasePath = path.join(workingDirectory, "carbonchain.db");
if (!fs.existsSync(databasePath)) {
  console.error("Database not found:", databasePath);
  console.error("No data was changed. Start the backend once to initialize the database, then retry.");
  process.exit(1);
}

const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupPath = path.join(workingDirectory, `carbonchain.backup-${timestamp}.db`);
fs.copyFileSync(databasePath, backupPath);

const db = new Database(databasePath);
db.pragma("foreign_keys = ON");

const tablesToClear = [
  "retirement_requests",
  "retirements",
  "project_admin_audit",
  "project_cancellation_audit",
  "oracle_assessments",
  "notifications",
  "credit_price_history",
  "trades",
  "portfolio",
  "carbon_credits",
  "projects",
];

try {
  const clearData = db.transaction(() => {
    const existingTables = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name)
    );

    const before = {};
    for (const table of tablesToClear) {
      if (!existingTables.has(table)) continue;
      before[table] = db.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get().count;
    }

    for (const table of tablesToClear) {
      if (existingTables.has(table)) db.prepare(`DELETE FROM "${table}"`).run();
    }

    if (existingTables.has("sqlite_sequence")) {
      const placeholders = tablesToClear.map(() => "?").join(",");
      db.prepare(`DELETE FROM sqlite_sequence WHERE name IN (${placeholders})`).run(...tablesToClear);
    }

    const after = {};
    for (const table of tablesToClear) {
      if (!existingTables.has(table)) continue;
      after[table] = db.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get().count;
    }

    const accountCount = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
    return { before, after, accountCount };
  });

  const result = clearData();
  console.log("\nCarbonChain data reset completed.");
  console.log("User accounts preserved:", result.accountCount);
  console.log("Database backup:", backupPath);
  console.log("\nRows cleared (before -> after):");
  for (const table of tablesToClear) {
    if (Object.prototype.hasOwnProperty.call(result.before, table)) {
      console.log(`  ${table}: ${result.before[table]} -> ${result.after[table]}`);
    }
  }
  console.log("\nProject and transaction tables are now empty. Database structure and application code are unchanged.");
} catch (error) {
  console.error("Reset failed. The transaction was rolled back.");
  console.error("Your backup is available at:", backupPath);
  console.error(error);
  process.exitCode = 1;
} finally {
  db.close();
}
