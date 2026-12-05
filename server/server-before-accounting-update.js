const express = require("express");
const cors = require("cors");
const Database = require("better-sqlite3");

const app = express();
const PORT = 5000;

app.use(cors());
app.use(express.json());

// ======================================================
// DATABASE
// ======================================================

const db = new Database("carbonchain.db");

db.pragma("foreign_keys = ON");

// ======================================================
// PROJECTS TABLE
// ======================================================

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

// ======================================================
// ADD MISSING PROJECT COLUMNS SAFELY
// ======================================================

function addColumnIfMissing(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();

  const exists = columns.some((item) => item.name === column);

  if (!exists) {
    db.prepare(
      `ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`
    ).run();
  }
}

// These columns allow the project lifecycle to be tracked.

addColumnIfMissing(
  "projects",
  "issuedCredits",
  "REAL NOT NULL DEFAULT 0"
);

addColumnIfMissing(
  "projects",
  "tokenizedCredits",
  "REAL NOT NULL DEFAULT 0"
);

addColumnIfMissing(
  "projects",
  "retiredCredits",
  "REAL NOT NULL DEFAULT 0"
);

// ======================================================
// CARBON CREDITS TABLE
// ======================================================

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

    FOREIGN KEY (projectId)
      REFERENCES projects(id)
      ON DELETE CASCADE
  )
`).run();

// ======================================================
// PORTFOLIO TABLE
// ======================================================

db.prepare(`
  CREATE TABLE IF NOT EXISTS portfolio (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    tokenId TEXT NOT NULL,

    creditsOwned REAL NOT NULL DEFAULT 0,

    totalSpent REAL NOT NULL DEFAULT 0,

    FOREIGN KEY (tokenId)
      REFERENCES carbon_credits(tokenId)
      ON DELETE CASCADE
  )
`).run();

// ======================================================
// TRADES TABLE
// ======================================================

db.prepare(`
  CREATE TABLE IF NOT EXISTS trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    tokenId TEXT NOT NULL,

    credits REAL NOT NULL,

    pricePerCredit REAL NOT NULL,

    totalAmount REAL NOT NULL,

    type TEXT NOT NULL,

    createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (tokenId)
      REFERENCES carbon_credits(tokenId)
      ON DELETE CASCADE
  )
`).run();

// ======================================================
// DEMO PROJECTS
// ======================================================

const projectCount = db
  .prepare("SELECT COUNT(*) AS count FROM projects")
  .get();

if (projectCount.count === 0) {

  const insertProject = db.prepare(`
    INSERT INTO projects
    (
      name,
      type,
      location,
      description,
      carbonReduction,
      evidence,
      status,
      issuedCredits,
      tokenizedCredits,
      retiredCredits
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertProject.run(
    "Nashik Solar Energy Project",
    "Renewable Energy",
    "Nashik, Maharashtra",
    "Solar energy project generating renewable electricity and reducing dependence on fossil-fuel-based power.",
    100,
    "Solar generation and environmental impact evidence.",
    "Verified",
    0,
    0,
    0
  );

  insertProject.run(
    "Nashik Afforestation Project",
    "Afforestation",
    "Nashik, Maharashtra",
    "Tree plantation project for carbon sequestration.",
    250,
    "Tree plantation and carbon sequestration evidence.",
    "Verified",
    0,
    0,
    0
  );
}

// ======================================================
// HEALTH CHECK
// ======================================================

app.get("/", (req, res) => {
  res.json({
    message: "CarbonChain API is running",
    status: "OK",
    database: "SQLite connected"
  });
});

// ======================================================
// GET ALL PROJECTS
// ======================================================

app.get("/api/projects", (req, res) => {

  try {

    const projects = db
      .prepare(`
        SELECT *
        FROM projects
        ORDER BY id ASC
      `)
      .all();

    res.json(projects);

  } catch (error) {

    console.error("Error fetching projects:", error);

    res.status(500).json({
      message: "Failed to fetch projects"
    });
  }
});

// ======================================================
// DASHBOARD STATISTICS
// ======================================================

app.get("/api/stats", (req, res) => {

  try {

    const totalCarbonCredits = db
      .prepare(`
        SELECT COALESCE(SUM(
          CASE
            WHEN status IN ('Verified', 'Issued', 'Tokenized')
            THEN carbonReduction
            ELSE 0
          END
        ), 0) AS total
        FROM projects
      `)
      .get();

    const verifiedProjects = db
      .prepare(`
        SELECT COUNT(*) AS count
        FROM projects
        WHERE status IN (
          'Verified',
          'Issued',
          'Tokenized',
          'Retired'
        )
      `)
      .get();

    const creditsIssued = db
      .prepare(`
        SELECT COALESCE(SUM(issuedCredits), 0) AS total
        FROM projects
      `)
      .get();

    const creditsRetired = db
      .prepare(`
        SELECT COALESCE(SUM(retiredCredits), 0) AS total
        FROM projects
      `)
      .get();

    const tokenizedCredits = db
      .prepare(`
        SELECT COALESCE(SUM(tokenizedCredits), 0) AS total
        FROM projects
      `)
      .get();

    res.json({
      totalCarbonCredits: totalCarbonCredits.total,
      verifiedProjects: verifiedProjects.count,
      creditsIssued: creditsIssued.total,
      creditsRetired: creditsRetired.total,
      tokenizedCredits: tokenizedCredits.total
    });

  } catch (error) {

    console.error("Error fetching statistics:", error);

    res.status(500).json({
      message: "Failed to fetch dashboard statistics"
    });
  }
});

// ======================================================
// REGISTER PROJECT
// ======================================================

app.post("/api/projects", (req, res) => {

  try {

    const {
      name,
      type,
      location,
      description,
      carbonReduction,
      evidence
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        message: "Project name is required"
      });
    }

    if (!type || !type.trim()) {
      return res.status(400).json({
        message: "Project type is required"
      });
    }

    if (!location || !location.trim()) {
      return res.status(400).json({
        message: "Project location is required"
      });
    }

    if (!description || !description.trim()) {
      return res.status(400).json({
        message: "Project description is required"
      });
    }

    if (!evidence || !evidence.trim()) {
      return res.status(400).json({
        message: "Project evidence is required"
      });
    }

    const reduction = Number(carbonReduction);

    if (!Number.isFinite(reduction) || reduction <= 0) {
      return res.status(400).json({
        message: "Carbon reduction must be a positive number"
      });
    }

    const result = db.prepare(`
      INSERT INTO projects
      (
        name,
        type,
        location,
        description,
        carbonReduction,
        evidence,
        status
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      name.trim(),
      type.trim(),
      location.trim(),
      description.trim(),
      reduction,
      evidence.trim(),
      "Pending Verification"
    );

    const project = db
      .prepare(`
        SELECT *
        FROM projects
        WHERE id = ?
      `)
      .get(result.lastInsertRowid);

    res.status(201).json(project);

  } catch (error) {

    console.error("Error registering project:", error);

    res.status(500).json({
      message: "Failed to register project"
    });
  }
});

// ======================================================
// VERIFY PROJECT
// ======================================================

app.put("/api/projects/:id/verify", (req, res) => {

  try {

    const projectId = Number(req.params.id);

    if (!Number.isInteger(projectId)) {
      return res.status(400).json({
        message: "Invalid project ID"
      });
    }

    const project = db
      .prepare(`
        SELECT *
        FROM projects
        WHERE id = ?
      `)
      .get(projectId);

    if (!project) {
      return res.status(404).json({
        message: "Project not found"
      });
    }

    if (project.status !== "Pending Verification") {
      return res.status(400).json({
        message: "Project is not awaiting verification"
      });
    }

    db.prepare(`
      UPDATE projects
      SET status = 'Verified'
      WHERE id = ?
    `).run(projectId);

    const updatedProject = db
      .prepare(`
        SELECT *
        FROM projects
        WHERE id = ?
      `)
      .get(projectId);

    res.json(updatedProject);

  } catch (error) {

    console.error("Error verifying project:", error);

    res.status(500).json({
      message: "Failed to verify project"
    });
  }
});

// ======================================================
// ISSUE CARBON CREDITS
// ======================================================

app.put("/api/projects/:id/issue", (req, res) => {

  try {

    const projectId = Number(req.params.id);

    const project = db
      .prepare(`
        SELECT *
        FROM projects
        WHERE id = ?
      `)
      .get(projectId);

    if (!project) {
      return res.status(404).json({
        message: "Project not found"
      });
    }

    if (project.status !== "Verified") {
      return res.status(400).json({
        message: "Only verified projects can issue carbon credits"
      });
    }

    const credits = Number(project.carbonReduction);

    db.prepare(`
      UPDATE projects
      SET
        status = 'Issued',
        issuedCredits = ?
      WHERE id = ?
    `).run(
      credits,
      projectId
    );

    const updatedProject = db
      .prepare(`
        SELECT *
        FROM projects
        WHERE id = ?
      `)
      .get(projectId);

    res.json(updatedProject);

  } catch (error) {

    console.error("Error issuing credits:", error);

    res.status(500).json({
      message: "Failed to issue carbon credits"
    });
  }
});

// ======================================================
// TOKENIZE CARBON CREDITS
// ======================================================

app.put("/api/projects/:id/tokenize", (req, res) => {

  try {

    const projectId = Number(req.params.id);

    const project = db
      .prepare(`
        SELECT *
        FROM projects
        WHERE id = ?
      `)
      .get(projectId);

    if (!project) {
      return res.status(404).json({
        message: "Project not found"
      });
    }

    if (project.status !== "Issued") {
      return res.status(400).json({
        message: "Credits must be issued before tokenization"
      });
    }

    if (project.tokenizedCredits > 0) {
      return res.status(400).json({
        message: "Project credits are already tokenized"
      });
    }

    const credits = Number(project.issuedCredits);

    const tokenId =
      `CC-${projectId}-${Date.now()}`;

    const pricePerCredit = 500;

    db.prepare(`
      INSERT INTO carbon_credits
      (
        projectId,
        tokenId,
        totalCredits,
        availableCredits,
        pricePerCredit,
        status
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      projectId,
      tokenId,
      credits,
      credits,
      pricePerCredit,
      "Available"
    );

    db.prepare(`
      UPDATE projects
      SET
        status = 'Tokenized',
        tokenizedCredits = ?
      WHERE id = ?
    `).run(
      credits,
      projectId
    );

    const updatedProject = db
      .prepare(`
        SELECT *
        FROM projects
        WHERE id = ?
      `)
      .get(projectId);

    res.json({
      project: updatedProject,
      tokenId: tokenId,
      credits: credits,
      pricePerCredit: pricePerCredit
    });

  } catch (error) {

    console.error("Error tokenizing project:", error);

    res.status(500).json({
      message: "Failed to tokenize carbon credits"
    });
  }
});

// ======================================================
// GET MARKETPLACE
// ======================================================

app.get("/api/marketplace", (req, res) => {

  try {

    const listings = db
      .prepare(`
        SELECT
          carbon_credits.id,
          carbon_credits.tokenId,
          carbon_credits.totalCredits,
          carbon_credits.availableCredits,
          carbon_credits.pricePerCredit,
          carbon_credits.status,

          projects.id AS projectId,
          projects.name,
          projects.type,
          projects.location,
          projects.description

        FROM carbon_credits

        JOIN projects
          ON projects.id = carbon_credits.projectId

        WHERE carbon_credits.availableCredits > 0

        ORDER BY carbon_credits.id ASC
      `)
      .all();

    res.json(listings);

  } catch (error) {

    console.error("Error fetching marketplace:", error);

    res.status(500).json({
      message: "Failed to fetch marketplace"
    });
  }
});

// ======================================================
// BUY CARBON CREDITS
// ======================================================

app.post("/api/marketplace/buy", (req, res) => {

  try {

    const {
      tokenId,
      credits
    } = req.body;

    const quantity = Number(credits);

    if (!tokenId) {
      return res.status(400).json({
        message: "Token ID is required"
      });
    }

    if (!Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({
        message: "Credit quantity must be positive"
      });
    }

    const token = db
      .prepare(`
        SELECT *
        FROM carbon_credits
        WHERE tokenId = ?
      `)
      .get(tokenId);

    if (!token) {
      return res.status(404).json({
        message: "Carbon token not found"
      });
    }

    if (quantity > token.availableCredits) {
      return res.status(400).json({
        message: "Not enough credits available"
      });
    }

    const totalAmount =
      quantity * token.pricePerCredit;

    const transaction = db.transaction(() => {

      db.prepare(`
        UPDATE carbon_credits
        SET availableCredits = availableCredits - ?
        WHERE tokenId = ?
      `).run(
        quantity,
        tokenId
      );

      const existingPortfolio = db
        .prepare(`
          SELECT *
          FROM portfolio
          WHERE tokenId = ?
        `)
        .get(tokenId);

      if (existingPortfolio) {

        db.prepare(`
          UPDATE portfolio
          SET
            creditsOwned = creditsOwned + ?,
            totalSpent = totalSpent + ?
          WHERE tokenId = ?
        `).run(
          quantity,
          totalAmount,
          tokenId
        );

      } else {

        db.prepare(`
          INSERT INTO portfolio
          (
            tokenId,
            creditsOwned,
            totalSpent
          )
          VALUES (?, ?, ?)
        `).run(
          tokenId,
          quantity,
          totalAmount
        );
      }

      db.prepare(`
        INSERT INTO trades
        (
          tokenId,
          credits,
          pricePerCredit,
          totalAmount,
          type
        )
        VALUES (?, ?, ?, ?, ?)
      `).run(
        tokenId,
        quantity,
        token.pricePerCredit,
        totalAmount,
        "BUY"
      );
    });

    transaction();

    res.json({
      message: "Carbon credits purchased successfully",
      tokenId: tokenId,
      creditsPurchased: quantity,
      pricePerCredit: token.pricePerCredit,
      totalAmount: totalAmount
    });

  } catch (error) {

    console.error("Error buying credits:", error);

    res.status(500).json({
      message: "Failed to purchase carbon credits"
    });
  }
});

// ======================================================
// GET PORTFOLIO
// ======================================================

app.get("/api/portfolio", (req, res) => {

  try {

    const portfolio = db
      .prepare(`
        SELECT
          portfolio.id,
          portfolio.tokenId,
          portfolio.creditsOwned,
          portfolio.totalSpent,

          projects.name,
          projects.type,
          projects.location

        FROM portfolio

        JOIN carbon_credits
          ON carbon_credits.tokenId = portfolio.tokenId

        JOIN projects
          ON projects.id = carbon_credits.projectId

        ORDER BY portfolio.id DESC
      `)
      .all();

    const totals = db
      .prepare(`
        SELECT
          COALESCE(SUM(creditsOwned), 0) AS totalCredits,
          COALESCE(SUM(totalSpent), 0) AS totalSpent
        FROM portfolio
      `)
      .get();

    res.json({
      holdings: portfolio,
      totalCredits: totals.totalCredits,
      totalSpent: totals.totalSpent
    });

  } catch (error) {

    console.error("Error fetching portfolio:", error);

    res.status(500).json({
      message: "Failed to fetch portfolio"
    });
  }
});

// ======================================================
// GET TRADE HISTORY
// ======================================================

app.get("/api/trades", (req, res) => {

  try {

    const trades = db
      .prepare(`
        SELECT
          trades.*,
          projects.name AS projectName

        FROM trades

        JOIN carbon_credits
          ON carbon_credits.tokenId = trades.tokenId

        JOIN projects
          ON projects.id = carbon_credits.projectId

        ORDER BY trades.id DESC
      `)
      .all();

    res.json(trades);

  } catch (error) {

    console.error("Error fetching trades:", error);

    res.status(500).json({
      message: "Failed to fetch trade history"
    });
  }
});

// ======================================================
// RETIRE CARBON CREDITS
// ======================================================

app.put("/api/projects/:id/retire", (req, res) => {

  try {

    const projectId = Number(req.params.id);

    const project = db
      .prepare(`
        SELECT *
        FROM projects
        WHERE id = ?
      `)
      .get(projectId);

    if (!project) {
      return res.status(404).json({
        message: "Project not found"
      });
    }

    if (
      project.status !== "Tokenized" &&
      project.status !== "Issued"
    ) {
      return res.status(400).json({
        message: "Project must have issued or tokenized credits before retirement"
      });
    }

    const creditsToRetire =
      project.status === "Tokenized"
        ? Number(project.tokenizedCredits)
        : Number(project.issuedCredits);

    db.prepare(`
      UPDATE projects
      SET
        status = 'Retired',
        retiredCredits = ?
      WHERE id = ?
    `).run(
      creditsToRetire,
      projectId
    );

    db.prepare(`
      UPDATE carbon_credits
      SET
        availableCredits = 0,
        status = 'Retired'
      WHERE projectId = ?
    `).run(projectId);

    const updatedProject = db
      .prepare(`
        SELECT *
        FROM projects
        WHERE id = ?
      `)
      .get(projectId);

    res.json(updatedProject);

  } catch (error) {

    console.error("Error retiring project:", error);

    res.status(500).json({
      message: "Failed to retire carbon credits"
    });
  }
});

// ======================================================
// DELETE PROJECT
// ======================================================

app.delete("/api/projects/:id", (req, res) => {

  try {

    const projectId = Number(req.params.id);

    const project = db
      .prepare(`
        SELECT *
        FROM projects
        WHERE id = ?
      `)
      .get(projectId);

    if (!project) {
      return res.status(404).json({
        message: "Project not found"
      });
    }

    db.prepare(`
      DELETE FROM projects
      WHERE id = ?
    `).run(projectId);

    res.json({
      message: "Project deleted successfully"
    });

  } catch (error) {

    console.error("Error deleting project:", error);

    res.status(500).json({
      message: "Failed to delete project"
    });
  }
});

// ======================================================
// START SERVER
// ======================================================

app.listen(PORT, () => {

  console.log(
    `CarbonChain API running at http://localhost:${PORT}`
  );

  console.log("SQLite database connected.");
});