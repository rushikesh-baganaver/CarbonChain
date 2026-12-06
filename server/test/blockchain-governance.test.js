const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Database = require("better-sqlite3");
const { mountBlockchainRoutes } = require("../blockchain-routes");

// These tests exercise the real Express route middleware without requiring an
// RPC endpoint, deployed contract, wallet key, or mutation of a developer DB.
process.env.BLOCKCHAIN_ENABLED = "false";

const MASTER_ONLY_ROUTES = [
  {
    name: "read delegated blockchain roles",
    method: "GET",
    path: "/api/master-admin/blockchain/roles"
  },
  {
    name: "create a delegated-role intent",
    method: "POST",
    path: "/api/master-admin/blockchain/role-intents",
    body: { targetUserId: 2, role: "ISSUER_ROLE", enabled: true }
  },
  {
    name: "create a platform-control intent",
    method: "POST",
    path: "/api/master-admin/blockchain/control-intents",
    body: { action: "pause" }
  }
];

function createHarness(role) {
  const db = new Database(":memory:");
  // blockchain-routes adds its own blockchain-specific columns to these
  // pre-existing application tables during mount.
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, role TEXT, email TEXT);
    CREATE TABLE projects (id INTEGER PRIMARY KEY);
    CREATE TABLE carbon_credits (id INTEGER PRIMARY KEY);
    CREATE TABLE retirement_requests (id INTEGER PRIMARY KEY);
    CREATE TABLE retirements (id INTEGER PRIMARY KEY);
    CREATE TABLE trades (id INTEGER PRIMARY KEY);
  `);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 1, username: "security-test", role };
    next();
  });
  const requireAuth = (_req, _res, next) => next();
  const requireRole = (...allowed) => (req, res, next) => {
    if (!req.user || !allowed.includes(req.user.role)) {
      return res.status(403).json({ message: "You do not have permission to perform this action." });
    }
    next();
  };

  mountBlockchainRoutes(app, db, requireAuth, requireRole);

  const server = app.listen(0);
  return {
    db,
    server,
    async close() {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      db.close();
    },
    url(path) {
      return `http://127.0.0.1:${server.address().port}${path}`;
    }
  };
}

for (const role of ["user", "admin", "reviewer"]) {
  for (const route of MASTER_ONLY_ROUTES) {
    test(`${role} cannot ${route.name}`, async () => {
      const harness = createHarness(role);
      try {
        const response = await fetch(harness.url(route.path), {
          method: route.method,
          headers: route.body ? { "content-type": "application/json" } : {},
          body: route.body ? JSON.stringify(route.body) : undefined
        });

        assert.equal(response.status, 403);
        const payload = await response.json();
        assert.match(payload.message, /permission/i);
        assert.equal(
          harness.db.prepare("SELECT COUNT(*) AS count FROM blockchain_operations").get().count,
          0,
          "unauthorized requests must not create blockchain operations"
        );
      } finally {
        await harness.close();
      }
    });
  }
}
