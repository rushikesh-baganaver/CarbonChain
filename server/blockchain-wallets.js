const crypto = require("node:crypto");

const ECRECOVER_ADDRESS = "0x0000000000000000000000000000000000000001";
const SECP256K1_HALF_ORDER = BigInt("0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0");
const SECP256K1_ORDER = BigInt("0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141");

function createWalletTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS wallet_link_challenges (
      id TEXT PRIMARY KEY,
      userId INTEGER NOT NULL,
      nonce TEXT NOT NULL UNIQUE,
      message TEXT NOT NULL,
      chainId INTEGER NOT NULL,
      expiresAt TEXT NOT NULL,
      consumedAt TEXT,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_wallet_challenges_user
      ON wallet_link_challenges(userId, expiresAt, consumedAt);
    CREATE TABLE IF NOT EXISTS wallet_accounts (
      walletAddress TEXT PRIMARY KEY COLLATE NOCASE,
      userId INTEGER NOT NULL UNIQUE,
      chainId INTEGER NOT NULL,
      linkedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS master_admin_wallet_guard (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      rootUserId INTEGER NOT NULL UNIQUE,
      walletAddress TEXT NOT NULL UNIQUE COLLATE NOCASE,
      chainId INTEGER NOT NULL,
      linkedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(rootUserId) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS wallet_governance_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actorId INTEGER,
      walletAddress TEXT NOT NULL,
      action TEXT NOT NULL,
      chainId INTEGER,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(actorId) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_wallet_audit_created
      ON wallet_governance_audit(createdAt DESC, id DESC);
  `);
}

function rpcUrlFromEnv() {
  const raw = String(process.env.BLOCKCHAIN_RPC_URL || "").trim();
  if (!raw) throw new Error("Wallet verification requires BLOCKCHAIN_RPC_URL to be configured.");
  let parsed;
  try { parsed = new URL(raw); } catch { throw new Error("The configured blockchain RPC URL is invalid."); }
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("The blockchain RPC URL must use HTTP or HTTPS.");
  return parsed.toString();
}

async function rpc(method, params) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(rpcUrlFromEnv(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: crypto.randomUUID(), method, params }),
      signal: controller.signal
    });
    if (!response.ok) throw new Error("Blockchain RPC request failed.");
    const body = await response.json();
    if (body.error) throw new Error("Blockchain RPC rejected the wallet verification request.");
    if (!Object.prototype.hasOwnProperty.call(body, "result")) throw new Error("Blockchain RPC returned an invalid response.");
    return body.result;
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Blockchain RPC timed out during wallet verification.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeChainId(value) {
  const chainId = Number(value);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new TypeError("A valid positive chain ID is required.");
  return chainId;
}

function validateSignature(signature) {
  const raw = String(signature || "").trim();
  if (!/^0x[0-9a-fA-F]{130}$/.test(raw)) throw new TypeError("Wallet signature must be a 65-byte personal-sign signature.");
  const bytes = raw.slice(2);
  const r = BigInt("0x" + bytes.slice(0, 64));
  const s = BigInt("0x" + bytes.slice(64, 128));
  let v = Number.parseInt(bytes.slice(128, 130), 16);
  if (v === 0 || v === 1) v += 27;
  if (v !== 27 && v !== 28) throw new TypeError("Wallet signature has an unsupported recovery value.");
  if (r <= 0n || r >= SECP256K1_ORDER || s <= 0n || s > SECP256K1_HALF_ORDER) {
    throw new TypeError("Wallet signature contains invalid or non-canonical values.");
  }
  return {
    v,
    r: "0x" + r.toString(16).padStart(64, "0"),
    s: "0x" + s.toString(16).padStart(64, "0")
  };
}

async function getRpcChainId() {
  const result = await rpc("eth_chainId", []);
  if (typeof result !== "string" || !/^0x[0-9a-fA-F]+$/.test(result)) throw new Error("Blockchain RPC returned an invalid chain ID.");
  const chainId = Number.parseInt(result, 16);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error("Blockchain RPC returned an unsupported chain ID.");
  return chainId;
}

async function recoverPersonalSignAddress(message, signature, expectedChainId) {
  const chainId = normalizeChainId(expectedChainId);
  const parsed = validateSignature(signature);
  const actualChainId = await getRpcChainId();
  if (actualChainId !== chainId) throw new Error(`Wallet is on chain ${chainId}, but the configured RPC is connected to chain ${actualChainId}.`);
  const prefix = Buffer.from("\x19Ethereum Signed Message:\n" + Buffer.byteLength(message, "utf8"), "utf8");
  const messageBytes = Buffer.concat([prefix, Buffer.from(message, "utf8")]);
  const hash = await rpc("web3_sha3", ["0x" + messageBytes.toString("hex")]);
  if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error("Blockchain RPC could not calculate the signed-message hash.");
  const word = value => value.replace(/^0x/, "").padStart(64, "0");
  const data = "0x" + hash.slice(2) + word("0x" + parsed.v.toString(16)) + word(parsed.r) + word(parsed.s);
  const recovered = await rpc("eth_call", [{ to: ECRECOVER_ADDRESS, data }, "latest"]);
  if (typeof recovered !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(recovered)) {
    throw new Error("Wallet signature could not be recovered by the configured EVM.");
  }
  const address = "0x" + recovered.slice(-40);
  if (/^0x0{40}$/i.test(address)) throw new Error("Wallet signature is invalid.");
  return { address, chainId };
}

function createWalletChallenge(db, { userId, chainId, origin }) {
  const normalizedChainId = normalizeChainId(chainId);
  const expectedChainId = String(process.env.BLOCKCHAIN_CHAIN_ID || "").trim();
  if (expectedChainId && normalizeChainId(expectedChainId) !== normalizedChainId) {
    throw new Error("Please switch MetaMask to the configured CarbonChain network before linking your wallet.");
  }
  const safeOrigin = String(origin || "").trim().slice(0, 200);
  if (!safeOrigin || /[\r\n]/.test(safeOrigin)) throw new TypeError("A valid application origin is required.");
  const id = crypto.randomUUID();
  const nonce = crypto.randomBytes(24).toString("hex");
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + 5 * 60 * 1000);
  const message = [
    "CarbonChain Wallet Ownership Verification",
    "",
    "Origin: " + safeOrigin,
    "User ID: " + Number(userId),
    "Wallet linking is an authentication proof only. It does not authorize a blockchain transaction.",
    "Chain ID: " + normalizedChainId,
    "Nonce: " + nonce,
    "Issued At: " + issuedAt.toISOString(),
    "Expiration Time: " + expiresAt.toISOString()
  ].join("\n");
  db.prepare("DELETE FROM wallet_link_challenges WHERE expiresAt <= ? OR consumedAt IS NOT NULL")
    .run(issuedAt.toISOString());
  db.prepare("INSERT INTO wallet_link_challenges (id,userId,nonce,message,chainId,expiresAt) VALUES (?,?,?,?,?,?)")
    .run(id, Number(userId), nonce, message, normalizedChainId, expiresAt.toISOString());
  return { challengeId: id, message, expiresAt: expiresAt.toISOString(), chainId: normalizedChainId };
}

function getWalletForUser(db, userId, rootUserId) {
  const wallet = db.prepare("SELECT walletAddress, chainId, linkedAt FROM wallet_accounts WHERE userId = ?").get(Number(userId)) || null;
  const rootWallet = db.prepare("SELECT walletAddress, chainId, linkedAt FROM master_admin_wallet_guard WHERE id = 1").get() || null;
  return {
    wallet,
    isMasterAdminRoot: Number(userId) === Number(rootUserId),
    masterAdminWallet: rootWallet
  };
}

async function verifyAndLinkWallet(db, { userId, challengeId, signature, rootUserId }) {
  const challenge = db.prepare("SELECT * FROM wallet_link_challenges WHERE id = ? AND userId = ?")
    .get(String(challengeId || ""), Number(userId));
  if (!challenge || challenge.consumedAt) throw new Error("Wallet verification challenge is missing or has already been used.");
  if (Date.parse(challenge.expiresAt) <= Date.now()) throw new Error("Wallet verification challenge has expired. Please try again.");
  const recovered = await recoverPersonalSignAddress(challenge.message, signature, challenge.chainId);
  const address = recovered.address.toLowerCase();
  const result = db.transaction(() => {
    const fresh = db.prepare("SELECT * FROM wallet_link_challenges WHERE id = ? AND userId = ?")
      .get(challenge.id, Number(userId));
    if (!fresh || fresh.consumedAt || Date.parse(fresh.expiresAt) <= Date.now()) {
      throw new Error("Wallet verification challenge has expired or was already used.");
    }
    const existingWallet = db.prepare("SELECT walletAddress, userId FROM wallet_accounts WHERE walletAddress = ? COLLATE NOCASE OR userId = ?")
      .get(address, Number(userId));
    if (existingWallet && Number(existingWallet.userId) !== Number(userId)) {
      throw new Error("This wallet is already linked to another CarbonChain account.");
    }
    if (existingWallet && existingWallet.walletAddress.toLowerCase() !== address) {
      throw new Error("This CarbonChain account already has a different wallet linked. Unlink it before linking another wallet.");
    }
    if (existingWallet) {
      const existingDetails = db.prepare("SELECT chainId FROM wallet_accounts WHERE userId = ?").get(Number(userId));
      if (Number(existingDetails.chainId) !== Number(challenge.chainId)) {
        throw new Error("This wallet is already linked on a different network. Unlink it before changing its network.");
      }
    }
    const isRoot = Number(userId) === Number(rootUserId);
    const rootWallet = db.prepare("SELECT * FROM master_admin_wallet_guard WHERE id = 1").get();
    if (isRoot && rootWallet && rootWallet.walletAddress.toLowerCase() !== address) {
      throw new Error("The Master Admin root wallet is already established. Root wallet rotation requires the dedicated recovery and handoff procedure.");
    }
    if (!existingWallet) {
      db.prepare("INSERT INTO wallet_accounts (walletAddress,userId,chainId) VALUES (?,?,?)")
        .run(address, Number(userId), challenge.chainId);
    }
    if (isRoot && !rootWallet) {
      db.prepare("INSERT INTO master_admin_wallet_guard (id,rootUserId,walletAddress,chainId) VALUES (1,?,?,?)")
        .run(Number(userId), address, challenge.chainId);
    }
    db.prepare("INSERT INTO wallet_governance_audit (actorId,walletAddress,action,chainId) VALUES (?,?,?,?)")
      .run(Number(userId), address, isRoot ? "MASTER_ADMIN_ROOT_WALLET_LINKED" : "USER_WALLET_LINKED", challenge.chainId);
    db.prepare("UPDATE wallet_link_challenges SET consumedAt = CURRENT_TIMESTAMP WHERE id = ? AND consumedAt IS NULL").run(challenge.id);
    return db.prepare("SELECT walletAddress,chainId,linkedAt FROM wallet_accounts WHERE userId = ?").get(Number(userId));
  })();
  return { wallet: result, isMasterAdminRoot: Number(userId) === Number(rootUserId) };
}

function unlinkWallet(db, { userId, rootUserId }) {
  if (Number(userId) === Number(rootUserId)) {
    const error = new Error("The Master Admin root wallet cannot be unlinked through the standard account flow.");
    error.code = "ROOT_WALLET_PROTECTED";
    throw error;
  }
  const existing = db.prepare("SELECT walletAddress,chainId FROM wallet_accounts WHERE userId = ?").get(Number(userId));
  if (!existing) return { unlinked: false };
  const result = db.transaction(() => {
    db.prepare("INSERT INTO wallet_governance_audit (actorId,walletAddress,action,chainId) VALUES (?,?,?,?)")
      .run(Number(userId), existing.walletAddress, "USER_WALLET_UNLINKED", existing.chainId);
    return db.prepare("DELETE FROM wallet_accounts WHERE userId = ?").run(Number(userId));
  })();
  return { unlinked: result.changes > 0 };
}

module.exports = {
  createWalletTables,
  createWalletChallenge,
  getWalletForUser,
  recoverPersonalSignAddress,
  verifyAndLinkWallet,
  unlinkWallet
};
