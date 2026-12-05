const test = require("node:test");
const assert = require("node:assert/strict");
const { encodeRoleCall, ROLE_BY_PERMISSION, verifySubmittedRoleTransaction } = require("../blockchain-role-sync");
const Database = require("better-sqlite3");

const ROLE = "0x" + "a".repeat(64);
const WALLET = "0x" + "b".repeat(40);

test("maps only application permissions that correspond to contract roles", () => {
  assert.equal(ROLE_BY_PERMISSION.PROJECT_REGISTER, "PROJECT_REGISTRAR_ROLE");
  assert.equal(ROLE_BY_PERMISSION.PROJECT_VERIFY, "VERIFIER_ROLE");
  assert.equal(ROLE_BY_PERMISSION.CREDIT_ISSUE, "ISSUER_ROLE");
  assert.equal(ROLE_BY_PERMISSION.PROJECT_DEACTIVATE, "VERIFIER_ROLE");
  assert.equal(ROLE_BY_PERMISSION.CREDIT_TRANSFER, undefined);
  assert.equal(ROLE_BY_PERMISSION.CREDIT_RETIRE, undefined);
  assert.equal(ROLE_BY_PERMISSION.CONTRACT_PAUSE, undefined);
});

test("encodes grantRole and revokeRole calls with the correct static ABI layout", () => {
  const grant = encodeRoleCall("GRANT", ROLE, WALLET);
  const revoke = encodeRoleCall("REVOKE", ROLE, WALLET);
  assert.equal(grant, "0x2f2ff15d" + "a".repeat(64) + "0".repeat(24) + "b".repeat(40));
  assert.equal(revoke, "0xd547741f" + "a".repeat(64) + "0".repeat(24) + "b".repeat(40));
});

test("rejects unsupported actions and malformed ABI values", () => {
  assert.throws(() => encodeRoleCall("DELETE", ROLE, WALLET), /GRANT or REVOKE/);
  assert.throws(() => encodeRoleCall("GRANT", "0x1234", WALLET), /bytes32/);
  assert.throws(() => encodeRoleCall("GRANT", ROLE, "wallet"), /wallet address/);
});

test("verifies the submitted transaction belongs to the root and targets the configured contract", async () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE master_admin_guard (id INTEGER, rootUserId INTEGER); CREATE TABLE master_admin_wallet_guard (id INTEGER, rootUserId INTEGER, walletAddress TEXT); CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT); CREATE TABLE wallet_accounts (userId INTEGER, walletAddress TEXT);");
  db.prepare("INSERT INTO master_admin_guard VALUES (1, 1)").run();
  db.prepare("INSERT INTO master_admin_wallet_guard VALUES (1, 1, ?)").run("0x" + "c".repeat(40));
  db.prepare("INSERT INTO users VALUES (2, 'reviewer')").run();
  db.prepare("INSERT INTO wallet_accounts VALUES (2, ?)").run(WALLET);
  const oldEnv = { ...process.env };
  process.env.BLOCKCHAIN_ENABLED = "true";
  process.env.BLOCKCHAIN_RPC_URL = "http://rpc.test";
  process.env.BLOCKCHAIN_CHAIN_ID = "31337";
  process.env.BLOCKCHAIN_CONTRACT_ADDRESS = "0x" + "d".repeat(40);
  const roleHash = "0x" + "e".repeat(64);
  const hash = "0x" + "f".repeat(64);
  const callData = encodeRoleCall("GRANT", roleHash, WALLET);
  const mock = async (_url, method) => {
    if (method === "eth_chainId") return "0x7a69";
    if (method === "eth_getTransactionByHash") return {
      hash, from: "0x" + "c".repeat(40), to: "0x" + "d".repeat(40),
      input: callData, chainId: "0x7a69"
    };
    if (method === "web3_sha3") return roleHash;
    throw new Error("Unexpected RPC method: " + method);
  };
  try {
    const result = await verifySubmittedRoleTransaction(db, { actorId: 1, transactionHash: hash }, mock);
    assert.equal(result.operation, "CONTRACT_ROLE_GRANT");
    assert.equal(result.permission, "PROJECT_REGISTER");
    assert.equal(result.fromAddress, "0x" + "c".repeat(40));
    assert.equal(result.toAddress, "0x" + "d".repeat(40));
    assert.equal(result.idempotencyKey, "contract-role-" + hash);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in oldEnv)) delete process.env[key];
    Object.assign(process.env, oldEnv);
    db.close();
  }
});

test("rejects a role transaction not sent by the protected root wallet", async () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE master_admin_guard (id INTEGER, rootUserId INTEGER); CREATE TABLE master_admin_wallet_guard (id INTEGER, rootUserId INTEGER, walletAddress TEXT);");
  db.prepare("INSERT INTO master_admin_guard VALUES (1, 1)").run();
  db.prepare("INSERT INTO master_admin_wallet_guard VALUES (1, 1, ?)").run("0x" + "c".repeat(40));
  const oldEnv = { ...process.env };
  process.env.BLOCKCHAIN_ENABLED = "true";
  process.env.BLOCKCHAIN_RPC_URL = "http://rpc.test";
  process.env.BLOCKCHAIN_CHAIN_ID = "31337";
  process.env.BLOCKCHAIN_CONTRACT_ADDRESS = "0x" + "d".repeat(40);
  const hash = "0x" + "f".repeat(64);
  const mock = async (_url, method) => {
    if (method === "eth_chainId") return "0x7a69";
    if (method === "eth_getTransactionByHash") return {
      hash, from: "0x" + "b".repeat(40), to: "0x" + "d".repeat(40),
      input: encodeRoleCall("GRANT", "0x" + "e".repeat(64), WALLET), chainId: "0x7a69"
    };
    throw new Error("Unexpected RPC method: " + method);
  };
  try {
    await assert.rejects(
      verifySubmittedRoleTransaction(db, { actorId: 1, transactionHash: hash }, mock),
      /not sent by the linked Master Admin root wallet/
    );
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in oldEnv)) delete process.env[key];
    Object.assign(process.env, oldEnv);
    db.close();
  }
});
