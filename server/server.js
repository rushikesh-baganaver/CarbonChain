const express = require("express");
const cors = require("cors");
const Database = require("better-sqlite3");

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// ======================================================
// DATABASE AND SAFE MIGRATIONS
// ======================================================

const db = new Database("carbonchain.db");
db.pragma("foreign_keys = ON");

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

// Users are demo accounts only. This is not authentication.
db.prepare(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`).run();

db.prepare(`INSERT OR IGNORE INTO users (id, username) VALUES (1, 'Demo Buyer')`).run();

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

// Seed demo projects only when the projects table is empty.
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

// ======================================================
// HELPERS
// ======================================================

function getUserId(req) {
  const raw = req.query.userId ?? req.body?.userId ?? 1;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) return null;
  return db.prepare("SELECT id, username FROM users WHERE id = ?").get(id) || null;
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

app.get("/", (req, res) => {
  res.json({ message: "CarbonChain API is running", status: "OK", database: "SQLite connected" });
});

app.get("/api/users", (req, res) => {
  try {
    res.json(db.prepare("SELECT id, username, createdAt FROM users ORDER BY id ASC").all());
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch users.");
  }
});

app.post("/api/users", (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    if (!username) return res.status(400).json({ message: "Username is required." });
    const result = db.prepare("INSERT INTO users (username) VALUES (?)").run(username);
    const user = db.prepare("SELECT id, username, createdAt FROM users WHERE id = ?").get(result.lastInsertRowid);
    return res.status(201).json({ message: "Demo user created successfully.", user });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ message: "That username already exists." });
    }
    return errorResponse(res, error, "Failed to create demo user.");
  }
});

// ======================================================
// PROJECTS AND DASHBOARD
// ======================================================

app.get("/api/projects", (req, res) => {
  try {
    res.json(db.prepare("SELECT * FROM projects ORDER BY id ASC").all());
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch projects.");
  }
});

app.get("/api/stats", (req, res) => {
  try {
    const stats = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status IN ('Verified','Issued','Tokenized','Retired') THEN carbonReduction ELSE 0 END), 0) AS totalCarbonCredits,
        SUM(CASE WHEN status IN ('Verified','Issued','Tokenized','Retired') THEN 1 ELSE 0 END) AS verifiedProjects,
        COALESCE(SUM(issuedCredits), 0) AS creditsIssued,
        COALESCE(SUM(retiredCredits), 0) AS creditsRetired,
        COALESCE(SUM(tokenizedCredits), 0) AS tokenizedCredits
      FROM projects
    `).get();
    res.json({ ...stats, verifiedProjects: stats.verifiedProjects || 0 });
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch dashboard statistics.");
  }
});

app.post("/api/projects", (req, res) => {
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
      INSERT INTO projects (name,type,location,description,carbonReduction,evidence,status)
      VALUES (?,?,?,?,?,?,'Pending Verification')
    `).run(name.trim(), type.trim(), location.trim(), description.trim(), reduction, evidence.trim());
    res.status(201).json(db.prepare("SELECT * FROM projects WHERE id = ?").get(result.lastInsertRowid));
  } catch (error) {
    return errorResponse(res, error, "Failed to register project.");
  }
});

app.put("/api/projects/:id/verify", (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid project ID." });
    const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
    if (!project) return res.status(404).json({ message: "Project not found." });
    if (project.status !== "Pending Verification") return res.status(400).json({ message: "Project is not awaiting verification." });
    db.prepare("UPDATE projects SET status = 'Verified' WHERE id = ?").run(id);
    res.json(db.prepare("SELECT * FROM projects WHERE id = ?").get(id));
  } catch (error) {
    return errorResponse(res, error, "Failed to verify project.");
  }
});

app.put("/api/projects/:id/issue", (req, res) => {
  try {
    const id = Number(req.params.id);
    const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid project ID." });
    if (!project) return res.status(404).json({ message: "Project not found." });
    if (project.status !== "Verified") return res.status(400).json({ message: "Only verified projects can issue carbon credits." });
    db.prepare("UPDATE projects SET status = 'Issued', issuedCredits = ? WHERE id = ?").run(Number(project.carbonReduction), id);
    res.json(db.prepare("SELECT * FROM projects WHERE id = ?").get(id));
  } catch (error) {
    return errorResponse(res, error, "Failed to issue carbon credits.");
  }
});

app.put("/api/projects/:id/tokenize", (req, res) => {
  try {
    const id = Number(req.params.id);
    const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid project ID." });
    if (!project) return res.status(404).json({ message: "Project not found." });
    if (project.status !== "Issued") return res.status(400).json({ message: "Credits must be issued before tokenization." });
    if (Number(project.tokenizedCredits) > 0) return res.status(400).json({ message: "Project credits are already tokenized." });
    const credits = Number(project.issuedCredits);
    const tokenId = `CC-${id}-${Date.now()}`;
    const pricePerCredit = 500;
    const transaction = db.transaction(() => {
      db.prepare(`INSERT INTO carbon_credits (projectId,tokenId,totalCredits,availableCredits,pricePerCredit,status) VALUES (?,?,?,?,?,'Available')`)
        .run(id, tokenId, credits, credits, pricePerCredit);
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
      WHERE c.availableCredits > 0 ORDER BY c.id ASC
    `).all());
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch marketplace.");
  }
});

app.post("/api/marketplace/buy", (req, res) => {
  try {
    const user = getUserId(req);
    if (!user) return res.status(400).json({ message: "A valid userId is required." });
    const { tokenId } = req.body;
    const quantity = validPositiveNumber(req.body.credits);
    if (!tokenId) return res.status(400).json({ message: "Token ID is required." });
    if (!quantity) return res.status(400).json({ message: "Credit quantity must be positive." });

    const token = db.prepare("SELECT * FROM carbon_credits WHERE tokenId = ?").get(tokenId);
    if (!token) return res.status(404).json({ message: "Carbon token not found." });
    if (quantity > Number(token.availableCredits)) return res.status(400).json({ message: "Not enough credits available." });

    const totalAmount = quantity * Number(token.pricePerCredit);
    const purchase = db.transaction(() => {
      const update = db.prepare(`UPDATE carbon_credits SET availableCredits = availableCredits - ? WHERE tokenId = ? AND availableCredits >= ?`)
        .run(quantity, tokenId, quantity);
      if (update.changes !== 1) throw new Error("Not enough credits available.");

      const holding = db.prepare("SELECT * FROM portfolio WHERE userId = ? AND tokenId = ?").get(user.id, tokenId);
      if (holding) {
        db.prepare("UPDATE portfolio SET creditsOwned = creditsOwned + ?, totalSpent = totalSpent + ? WHERE id = ?")
          .run(quantity, totalAmount, holding.id);
      } else {
        db.prepare("INSERT INTO portfolio (userId,tokenId,creditsOwned,totalSpent) VALUES (?,?,?,?)")
          .run(user.id, tokenId, quantity, totalAmount);
      }
      db.prepare("INSERT INTO trades (userId,tokenId,credits,pricePerCredit,totalAmount,type) VALUES (?,?,?,?,?,'BUY')")
        .run(user.id, tokenId, quantity, token.pricePerCredit, totalAmount);
    });
    purchase();
    res.json({ message: "Carbon credits purchased successfully.", userId: user.id, tokenId, creditsPurchased: quantity, pricePerCredit: token.pricePerCredit, totalAmount });
  } catch (error) {
    if (error.message === "Not enough credits available.") return res.status(400).json({ message: error.message });
    return errorResponse(res, error, "Failed to purchase carbon credits.");
  }
});

// ======================================================
// USER-SPECIFIC PORTFOLIO AND TRADE HISTORY
// ======================================================

app.get("/api/portfolio", (req, res) => {
  try {
    const user = getUserId(req);
    if (!user) return res.status(400).json({ message: "A valid userId is required." });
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

app.get("/api/trades", (req, res) => {
  try {
    const user = getUserId(req);
    if (!user) return res.status(400).json({ message: "A valid userId is required." });
    const trades = db.prepare(`
      SELECT t.*,p.name AS projectName
      FROM trades t
      JOIN carbon_credits c ON c.tokenId = t.tokenId
      JOIN projects p ON p.id = c.projectId
      WHERE t.userId = ?
      ORDER BY t.id DESC
    `).all(user.id);
    res.json({ userId: user.id, username: user.username, trades });
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch trade history.");
  }
});

// ======================================================
// BUYER-OWNED CREDIT RETIREMENT
// ======================================================

// Retire credits owned by a buyer, not all credits belonging to a project.
// Request body: { userId, tokenId, credits, reason? }
app.post("/api/portfolio/retire", (req, res) => {
  try {
    const user = getUserId(req);
    if (!user) return res.status(400).json({ message: "A valid userId is required." });
    const { tokenId } = req.body;
    const quantity = validPositiveNumber(req.body.credits);
    const reason = req.body.reason ? String(req.body.reason).trim() : null;
    if (!tokenId) return res.status(400).json({ message: "Token ID is required." });
    if (!quantity) return res.status(400).json({ message: "Retirement quantity must be positive." });

    const holding = db.prepare("SELECT * FROM portfolio WHERE userId = ? AND tokenId = ?").get(user.id, tokenId);
    if (!holding || Number(holding.creditsOwned) < quantity) {
      return res.status(400).json({ message: "You do not own enough credits to retire this amount." });
    }
    const token = db.prepare("SELECT * FROM carbon_credits WHERE tokenId = ?").get(tokenId);
    if (!token) return res.status(404).json({ message: "Carbon token not found." });

    const retirementReference = `RET-${user.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const retire = db.transaction(() => {
      db.prepare("UPDATE portfolio SET creditsOwned = creditsOwned - ? WHERE id = ?").run(quantity, holding.id);
      const remaining = Number(holding.creditsOwned) - quantity;
      if (remaining <= 0) {
        db.prepare("DELETE FROM portfolio WHERE id = ?").run(holding.id);
      }
      db.prepare(`
        INSERT INTO retirements (projectId,userId,tokenId,credits,amount,reason,retirementReference,retiredAt)
        VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
      `).run(token.projectId, user.id, tokenId, quantity, quantity, reason, retirementReference);
      db.prepare("UPDATE projects SET retiredCredits = retiredCredits + ? WHERE id = ?").run(quantity, token.projectId);
      // A project is marked Retired only when all issued credits have been retired.
      const totals = db.prepare("SELECT issuedCredits,retiredCredits FROM projects WHERE id = ?").get(token.projectId);
      if (Number(totals.issuedCredits) > 0 && Number(totals.retiredCredits) >= Number(totals.issuedCredits)) {
        db.prepare("UPDATE projects SET status = 'Retired' WHERE id = ?").run(token.projectId);
      }
    });
    retire();

    res.status(201).json({
      message: "Your carbon credits have been permanently retired.",
      userId: user.id,
      tokenId,
      creditsRetired: quantity,
      retirementReference
    });
  } catch (error) {
    return errorResponse(res, error, "Failed to retire carbon credits.");
  }
});

// Retirement ledger. Optional ?userId= filters records to one buyer.
app.get("/api/retirements", (req, res) => {
  try {
    const user = getUserId(req);
    if (!user) return res.status(400).json({ message: "A valid userId is required." });
    const records = db.prepare(`
      SELECT r.*,u.username,p.name AS projectName
      FROM retirements r
      JOIN users u ON u.id = r.userId
      JOIN projects p ON p.id = r.projectId
      WHERE r.userId = ?
      ORDER BY r.id DESC
    `).all(user.id);
    res.json({ userId: user.id, retirements: records });
  } catch (error) {
    return errorResponse(res, error, "Failed to fetch retirement records.");
  }
});

// ======================================================
// PROTECTED PROJECT DELETION
// ======================================================

app.delete("/api/projects/:id", (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid project ID." });
    const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
    if (!project) return res.status(404).json({ message: "Project not found." });

    const history = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM trades t JOIN carbon_credits c ON c.tokenId = t.tokenId WHERE c.projectId = ?) AS tradeCount,
        (SELECT COUNT(*) FROM retirements WHERE projectId = ?) AS retirementCount,
        (SELECT COUNT(*) FROM portfolio pf JOIN carbon_credits c ON c.tokenId = pf.tokenId WHERE c.projectId = ?) AS portfolioCount
    `).get(id, id, id);

    if (history.tradeCount > 0 || history.retirementCount > 0 || history.portfolioCount > 0) {
      return res.status(409).json({
        message: "This project cannot be deleted because it has transaction, portfolio, or retirement history.",
        history
      });
    }

    db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    res.json({ message: "Project deleted successfully." });
  } catch (error) {
    return errorResponse(res, error, "Failed to delete project.");
  }
});

// NOTE: The unsafe project-wide retirement endpoint has deliberately been removed.
// Use POST /api/portfolio/retire to retire only the authenticated-in-demo buyer's holdings.

// ======================================================
// START SERVER
// ======================================================

app.listen(PORT, () => {
  console.log(`CarbonChain API running at http://localhost:${PORT}`);
  console.log("SQLite database connected.");
});
