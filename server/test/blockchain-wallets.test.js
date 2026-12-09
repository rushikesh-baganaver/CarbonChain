const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const {
  createWalletTables,
  createWalletChallenge,
  getWalletForUser,
  recoverPersonalSignAddress,
  verifyAndLinkWallet,
  unlinkWallet
} = require("../blockchain-wallets");

const ORIGINAL_FETCH = global.fetch;
const ORIGINAL_RPC = process.env.BLOCKCHAIN_RPC_URL;
const ORIGINAL_CHAIN = process.env.BLOCKCHAIN_CHAIN_ID;
const ADDRESS = "0x1234567890123456789012345678901234567890";
const SIGNATURE = "0x" + "0".repeat(63) + "1" + "0".repeat(63) + "1" + "1b";

function setup() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL, role TEXT NOT NULL);
    INSERT INTO users VALUES (1,'root','master_admin');
    INSERT INTO users VALUES (2,'member','user');
  `);
  createWalletTables(db);
  return db;
}

function mockRpc({ chainId = "0x7a69", address = ADDRESS } = {}) {
  const calls = [];
  global.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    calls.push(request);
    let result;
    if (request.method === "eth_chainId") result = chainId;
    else if (request.method === "web3_sha3") result = "0x" + "ab".repeat(32);
    else if (request.method === "eth_call") result = "0x" + "0".repeat(24) + address.slice(2);
    else throw new Error("Unexpected RPC method " + request.method);
    return { ok: true, json: async () => ({ jsonrpc: "2.0", id: request.id, result }) };
  };
  return calls;
}

test.beforeEach(() => {
  process.env.BLOCKCHAIN_RPC_URL = "http://127.0.0.1:8545";
  process.env.BLOCKCHAIN_CHAIN_ID = "31337";
});

test.after(() => {
  global.fetch = ORIGINAL_FETCH;
  if (ORIGINAL_RPC === undefined) delete process.env.BLOCKCHAIN_RPC_URL;
  else process.env.BLOCKCHAIN_RPC_URL = ORIGINAL_RPC;
  if (ORIGINAL_CHAIN === undefined) delete process.env.BLOCKCHAIN_CHAIN_ID;
  else process.env.BLOCKCHAIN_CHAIN_ID = ORIGINAL_CHAIN;
});

test("recovers an address through the EVM ecrecover precompile", async () => {
  const calls = mockRpc();
  const result = await recoverPersonalSignAddress("CarbonChain test", SIGNATURE, 31337);
  assert.equal(result.address.toLowerCase(), ADDRESS.toLowerCase());
  assert.equal(result.chainId, 31337);
  assert.deepEqual(calls.map(call => call.method), ["eth_chainId", "web3_sha3", "eth_call"]);
  assert.equal(calls[2].params[0].to, "0x0000000000000000000000000000000000000001");
  assert.equal(calls[2].params[0].data.length, 2 + 64 * 4);
  assert.equal(calls[2].params[0].data.slice(2 + 64, 2 + 128), "0".repeat(62) + "1b");
});

test("rejects malformed, high-s and unsupported signatures before RPC", async () => {
  let called = false;
  global.fetch = async () => { called = true; throw new Error("should not call RPC"); };
  await assert.rejects(recoverPersonalSignAddress("message", "0x1234", 31337), /65-byte/);
  const highS = "0x" + "0".repeat(63) + "1" + "f".repeat(64) + "1b";
  await assert.rejects(recoverPersonalSignAddress("message", highS, 31337), /non-canonical/);
  const badV = "0x" + "0".repeat(63) + "1" + "0".repeat(63) + "1" + "02";
  await assert.rejects(recoverPersonalSignAddress("message", badV, 31337), /recovery value/);
  assert.equal(called, false);
});

test("rejects RPC chain mismatch", async () => {
  mockRpc({ chainId: "0x1" });
  await assert.rejects(recoverPersonalSignAddress("message", SIGNATURE, 31337), /connected to chain 1/);
});

test("creates short-lived, user-bound, single-use wallet challenges", () => {
  const db = setup();
  const challenge = createWalletChallenge(db, { userId: 2, chainId: 31337, origin: "http://localhost:5173" });
  assert.ok(challenge.challengeId);
  assert.match(challenge.message, /CarbonChain Wallet Ownership Verification/);
  assert.match(challenge.message, /User ID: 2/);
  assert.match(challenge.message, /Chain ID: 31337/);
  assert.match(challenge.message, /Nonce:/);
  assert.ok(Date.parse(challenge.expiresAt) > Date.now());
  assert.throws(() => createWalletChallenge(db, { userId: 2, chainId: 1, origin: "http://localhost:5173" }), /configured CarbonChain network/);
  db.close();
});

test("links the recovered wallet once and records the root wallet guard", async () => {
  const db = setup();
  const challenge = createWalletChallenge(db, { userId: 1, chainId: 31337, origin: "http://localhost:5173" });
  mockRpc();
  const linked = await verifyAndLinkWallet(db, { userId: 1, challengeId: challenge.challengeId, signature: SIGNATURE, rootUserId: 1 });
  assert.equal(linked.wallet.walletAddress.toLowerCase(), ADDRESS.toLowerCase());
  assert.equal(linked.isMasterAdminRoot, true);
  const state = getWalletForUser(db, 1, 1);
  assert.equal(state.masterAdminWallet.walletAddress.toLowerCase(), ADDRESS.toLowerCase());
  assert.equal(state.isMasterAdminRoot, true);
  assert.throws(() => unlinkWallet(db, { userId: 1, rootUserId: 1 }), error => error.code === "ROOT_WALLET_PROTECTED");
  const audit = db.prepare("SELECT action FROM wallet_governance_audit").all();
  assert.deepEqual(audit.map(row => row.action), ["MASTER_ADMIN_ROOT_WALLET_LINKED"]);
  await assert.rejects(verifyAndLinkWallet(db, { userId: 1, challengeId: challenge.challengeId, signature: SIGNATURE, rootUserId: 1 }), /already been used/);
  db.close();
});

test("prevents a wallet from being linked to a second account", async () => {
  const db = setup();
  const first = createWalletChallenge(db, { userId: 2, chainId: 31337, origin: "http://localhost:5173" });
  mockRpc();
  await verifyAndLinkWallet(db, { userId: 2, challengeId: first.challengeId, signature: SIGNATURE, rootUserId: 1 });
  const second = createWalletChallenge(db, { userId: 1, chainId: 31337, origin: "http://localhost:5173" });
  mockRpc();
  await assert.rejects(verifyAndLinkWallet(db, { userId: 1, challengeId: second.challengeId, signature: SIGNATURE, rootUserId: 1 }), /already linked to another/);
  db.close();
});

test("allows a non-root user to unlink with an audit record", async () => {
  const db = setup();
  const challenge = createWalletChallenge(db, { userId: 2, chainId: 31337, origin: "http://localhost:5173" });
  mockRpc();
  await verifyAndLinkWallet(db, { userId: 2, challengeId: challenge.challengeId, signature: SIGNATURE, rootUserId: 1 });
  assert.deepEqual(unlinkWallet(db, { userId: 2, rootUserId: 1 }), { unlinked: true });
  assert.equal(getWalletForUser(db, 2, 1).wallet, null);
  const audit = db.prepare("SELECT action FROM wallet_governance_audit ORDER BY id").all();
  assert.deepEqual(audit.map(row => row.action), ["USER_WALLET_LINKED", "USER_WALLET_UNLINKED"]);
  db.close();
});

test("rejects expired wallet challenges", async () => {
  const db = setup();
  const challenge = createWalletChallenge(db, { userId: 2, chainId: 31337, origin: "http://localhost:5173" });
  db.prepare("UPDATE wallet_link_challenges SET expiresAt = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), challenge.challengeId);
  mockRpc();
  await assert.rejects(verifyAndLinkWallet(db, { userId: 2, challengeId: challenge.challengeId, signature: SIGNATURE, rootUserId: 1 }), /expired/);
  db.close();
});
