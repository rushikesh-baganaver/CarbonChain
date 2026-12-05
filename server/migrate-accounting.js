const Database = require("better-sqlite3");

const db = new Database("carbonchain.db");

db.pragma("foreign_keys = ON");

function addColumnIfMissing(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();

  if (!columns.some((item) => item.name === column)) {
    db.prepare(
      `ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`
    ).run();
  }
}

try {
  const migrate = db.transaction(() => {

    // =========================================
    // 1. CREATE USERS TABLE
    // =========================================

    db.prepare(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).run();

    // Create initial demo buyer
    db.prepare(`
      INSERT OR IGNORE INTO users (username)
      VALUES ('Demo Buyer')
    `).run();

    const demoUser = db.prepare(`
      SELECT id FROM users
      WHERE username = 'Demo Buyer'
    `).get();

    const userId = demoUser.id;

    // =========================================
    // 2. UPGRADE PORTFOLIO TABLE
    // =========================================

    const portfolioColumns = db
      .prepare("PRAGMA table_info(portfolio)")
      .all();

    if (!portfolioColumns.some((c) => c.name === "userId")) {

      db.prepare(`
        CREATE TABLE portfolio_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          userId INTEGER NOT NULL,
          tokenId TEXT NOT NULL,
          creditsOwned REAL NOT NULL DEFAULT 0,
          totalSpent REAL NOT NULL DEFAULT 0,

          UNIQUE(userId, tokenId),

          FOREIGN KEY (userId)
            REFERENCES users(id),

          FOREIGN KEY (tokenId)
            REFERENCES carbon_credits(tokenId)
        )
      `).run();

      // Preserve and assign existing holdings
      db.prepare(`
        INSERT INTO portfolio_new
          (id, userId, tokenId, creditsOwned, totalSpent)
        SELECT
          MIN(id),
          ?,
          tokenId,
          SUM(creditsOwned),
          SUM(totalSpent)
        FROM portfolio
        GROUP BY tokenId
      `).run(userId);

      db.prepare("DROP TABLE portfolio").run();

      db.prepare(`
        ALTER TABLE portfolio_new
        RENAME TO portfolio
      `).run();
    }

    // =========================================
    // 3. UPGRADE TRADES TABLE
    // =========================================

    addColumnIfMissing(
      "trades",
      "userId",
      "INTEGER REFERENCES users(id)"
    );

    // Assign historical purchases to Demo Buyer
    db.prepare(`
      UPDATE trades
      SET userId = ?
      WHERE userId IS NULL
    `).run(userId);

    // =========================================
    // 4. UPGRADE EXISTING RETIREMENTS TABLE
    // =========================================

    addColumnIfMissing(
      "retirements",
      "userId",
      "INTEGER REFERENCES users(id)"
    );

    addColumnIfMissing(
      "retirements",
      "tokenId",
      "TEXT REFERENCES carbon_credits(tokenId)"
    );

    addColumnIfMissing(
      "retirements",
      "credits",
      "REAL"
    );

    addColumnIfMissing(
      "retirements",
      "retirementReference",
      "TEXT"
    );

    addColumnIfMissing(
      "retirements",
      "createdAt",
      "TEXT"
    );

    // Preserve any older retirement records
    db.prepare(`
      UPDATE retirements
      SET
        userId = COALESCE(userId, ?),
        credits = COALESCE(credits, amount),
        tokenId = COALESCE(
          tokenId,
          (
            SELECT tokenId
            FROM carbon_credits
            WHERE carbon_credits.projectId = retirements.projectId
            LIMIT 1
          )
        ),
        retirementReference = COALESCE(
          retirementReference,
          'LEGACY-RETIREMENT-' || id
        ),
        createdAt = COALESCE(createdAt, retiredAt)
    `).run(userId);

    // =========================================
    // 5. CREATE INDEXES
    // =========================================

    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_portfolio_user
      ON portfolio(userId)
    `).run();

    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_trades_user
      ON trades(userId)
    `).run();

    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_retirements_user
      ON retirements(userId)
    `).run();

    db.prepare(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_retirement_reference
      ON retirements(retirementReference)
      WHERE retirementReference IS NOT NULL
    `).run();

  });

  migrate();

  console.log("\nMigration completed successfully!");

  console.log("\nUSERS:");
  console.table(db.prepare("SELECT * FROM users").all());

  console.log("\nPORTFOLIO:");
  console.table(db.prepare("SELECT * FROM portfolio").all());

  console.log("\nTRADES:");
  console.table(db.prepare("SELECT * FROM trades").all());

  console.log("\nRETIREMENTS:");
  console.table(db.prepare("SELECT * FROM retirements").all());

} catch (error) {

  console.error("\nMigration failed:", error.message);
  process.exitCode = 1;

} finally {
  db.close();
}