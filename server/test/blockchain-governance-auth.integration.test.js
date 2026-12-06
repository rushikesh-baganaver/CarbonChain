const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const net = require("node:net");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");

const serverEntry = path.resolve(__dirname, "../server.js");

async function unusedPort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => probe.listen(0, "127.0.0.1", error => error ? reject(error) : resolve()));
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(url, child) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`CarbonChain server exited early with code ${child.exitCode}`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error("CarbonChain server did not become ready within 15 seconds.");
}

async function register(baseUrl, username, email) {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, email, password: "Governance-Test-Password-2026" })
  });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.ok(body.token);
  return body;
}

test("real HTTP authentication and database-backed roles protect Master Admin governance routes", async t => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "carbonchain-governance-"));
  const port = await unusedPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [serverEntry], {
    cwd: tempDir,
    env: {
      ...process.env,
      PORT: String(port),
      BLOCKCHAIN_ENABLED: "false",
      SEED_DEMO_DATA: "false"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });

  try {
    await waitForServer(baseUrl, child);

    const master = await register(baseUrl, "Governance Master", "governance-master@example.test");
    const user = await register(baseUrl, "Governance User", "governance-user@example.test");
    const admin = await register(baseUrl, "Governance Admin", "governance-admin@example.test");
    const reviewer = await register(baseUrl, "Governance Reviewer", "governance-reviewer@example.test");

    const db = new Database(path.join(tempDir, "carbonchain.db"));
    try {
      db.prepare("UPDATE users SET role='admin' WHERE id=?").run(admin.user.id);
      db.prepare("UPDATE users SET role='reviewer' WHERE id=?").run(reviewer.user.id);
      assert.equal(db.prepare("SELECT role FROM users WHERE id=?").get(master.user.id).role, "user");
      // Simulate the separate, shell-only provisioning command. Public signup
      // itself must never confer Master Admin authority.
      db.prepare("UPDATE users SET role='master_admin' WHERE id=?").run(master.user.id);
    } finally {
      db.close();
    }

    const protectedRoutes = [
      { method: "GET", path: "/api/master-admin/blockchain/roles" },
      {
        method: "POST",
        path: "/api/master-admin/blockchain/role-intents",
        body: { targetUserId: admin.user.id, role: "ISSUER_ROLE", enabled: true }
      },
      {
        method: "POST",
        path: "/api/master-admin/blockchain/control-intents",
        body: { action: "pause" }
      }
    ];

    await t.test("missing and invalid bearer tokens are rejected with 401", async () => {
      for (const route of protectedRoutes) {
        for (const authorization of [null, "Bearer invalid-session-token"]) {
          const response = await fetch(baseUrl + route.path, {
            method: route.method,
            headers: {
              ...(authorization ? { authorization } : {}),
              ...(route.body ? { "content-type": "application/json" } : {})
            },
            body: route.body ? JSON.stringify(route.body) : undefined
          });
          assert.equal(response.status, 401, `${route.method} ${route.path} with ${authorization || "no token"}`);
        }
      }
    });

    for (const [label, account] of [["normal user", user], ["Admin", admin], ["Reviewer", reviewer]]) {
      await t.test(`${label} with a real login session cannot access Master Admin governance routes`, async () => {
        for (const route of protectedRoutes) {
          const response = await fetch(baseUrl + route.path, {
            method: route.method,
            headers: {
              authorization: `Bearer ${account.token}`,
              ...(route.body ? { "content-type": "application/json" } : {})
            },
            body: route.body ? JSON.stringify(route.body) : undefined
          });
          const body = await response.json();
          assert.equal(response.status, 403, JSON.stringify({ route, body }));
          assert.match(body.message, /permission/i);
        }
      });
    }

    await t.test("Master Admin session passes the real role guard (then safely stops because blockchain is disabled)", async () => {
      const response = await fetch(baseUrl + "/api/master-admin/blockchain/roles", {
        headers: { authorization: `Bearer ${master.token}` }
      });
      const body = await response.json();
      assert.equal(response.status, 400, JSON.stringify(body));
      assert.notEqual(response.status, 401);
      assert.notEqual(response.status, 403);
    });

    await t.test("unauthorized attempts create no blockchain operations", () => {
      const db = new Database(path.join(tempDir, "carbonchain.db"));
      try {
        const count = db.prepare("SELECT COUNT(*) AS count FROM blockchain_operations").get().count;
        assert.equal(count, 0);
      } finally {
        db.close();
      }
    });
  } finally {
    child.kill();
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      const timeout = setTimeout(resolve, 3000);
      child.once("exit", () => { clearTimeout(timeout); resolve(); });
    });
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (child.exitCode !== null && child.exitCode !== 0 && child.signal !== "SIGTERM") {
      assert.fail(`CarbonChain test server exited unexpectedly. Output: ${output}`);
    }
  }
});
