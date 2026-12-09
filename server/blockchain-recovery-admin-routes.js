"use strict";

const crypto = require("node:crypto");
const { buildReorgRecoveryPlan } = require("./blockchain-operation-recovery");
const { recoverOrphanedOperations } = require("./blockchain-operation-recovery-executor");

function stable(value) {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stable(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}
function digest(value) {
  return crypto.createHash("sha256").update(stable(value)).digest("hex");
}
function approvalMessage({ id, planDigest, chainId, contractAddress, ancestorBlock, operationIds }) {
  return [
    "CarbonChain Master Admin reorganisation recovery approval",
    "Approval ID: " + id,
    "Plan SHA-256: " + planDigest,
    "Chain ID: " + chainId,
    "Contract: " + contractAddress,
    "Common ancestor block: " + ancestorBlock,
    "Operation IDs: " + operationIds.join(","),
    "This signature authorizes only the exact previewed database recovery. It does not submit a blockchain transaction."
  ].join("\\n");
}
function validateOperationIds(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw new Error("Provide between 1 and 100 operation IDs.");
  }
  const ids = value.map(Number);
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
    throw new Error("Operation IDs must be unique positive integers.");
  }
  return ids;
}
function assertRootMasterAdmin(db, userId, ready) {
  const user = db.prepare("SELECT id,role FROM users WHERE id=?").get(userId);
  if (!user || user.role !== "master_admin") throw new Error("Only the Master Admin account may approve reorganisation recovery.");
  const wallet = db.prepare("SELECT address FROM blockchain_wallets WHERE userId=? ORDER BY verifiedAt DESC LIMIT 1").get(userId);
  if (!wallet || wallet.address.toLowerCase() !== ready.masterAdmin.toLowerCase()) {
    throw new Error("Recovery approval requires the verified immutable Master Admin root wallet.");
  }
  return wallet;
}

function mountBlockchainRecoveryAdminRoutes(app, db, requireAuth, requireRole, chain) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS blockchain_recovery_approvals (
      id TEXT PRIMARY KEY,
      approvedBy INTEGER NOT NULL,
      chainId INTEGER NOT NULL,
      contractAddress TEXT NOT NULL,
      ancestorBlock INTEGER NOT NULL,
      operationIdsJson TEXT NOT NULL,
      planDigest TEXT NOT NULL,
      planJson TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'READY',
      expiresAt TEXT NOT NULL,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      executedAt TEXT,
      resultJson TEXT,
      FOREIGN KEY(approvedBy) REFERENCES users(id)
    );
  `);

  app.post("/api/master-admin/blockchain/reorg-recovery/preview",
    requireAuth, requireRole("master_admin"), async (req, res) => {
      try {
        const ready = await chain.assertReady();
        assertRootMasterAdmin(db, req.user.id, ready);
        const operationIds = validateOperationIds(req.body.operationIds);
        const ancestorBlock = Number(req.body.ancestorBlock);
        if (!Number.isSafeInteger(ancestorBlock) || ancestorBlock < 0) {
          return res.status(400).json({ message: "ancestorBlock must be a non-negative whole number." });
        }
        const plan = buildReorgRecoveryPlan(db, {
          operationIds, chainId: ready.chainId,
          contractAddress: ready.cfg.contractAddress, ancestorBlock
        });
        const planDigest = digest(plan);
        const id = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
        const signedMessage = approvalMessage({
          id, planDigest, chainId: ready.chainId, contractAddress: ready.cfg.contractAddress,
          ancestorBlock, operationIds
        });
        db.prepare(`INSERT INTO blockchain_recovery_approvals
          (id,approvedBy,chainId,contractAddress,ancestorBlock,operationIdsJson,planDigest,planJson,expiresAt)
          VALUES(?,?,?,?,?,?,?,?,?)`).run(
          id, req.user.id, ready.chainId, ready.cfg.contractAddress, ancestorBlock,
          JSON.stringify(operationIds), planDigest, JSON.stringify(plan), expiresAt
        );
        return res.status(201).json({
          approvalId: id, expiresAt, planDigest,
          mode: plan.mode, safeToPlan: plan.safeToPlan, writesPerformed: false,
          chainId: ready.chainId, contractAddress: ready.cfg.contractAddress,
          ancestorBlock, operationOrder: plan.operationOrder,
          effectCount: plan.effectCount,
          preservedAuditEffectCount: plan.preservedAuditEffectCount,
          confirmationPhrase: "REVERSE " + operationIds.length + " OPERATIONS",\n          approvalMessage: signedMessage,
          warning: "Preview only. Execution requires this Master Admin approval, a fresh canonical orphan proof for every transaction, and an unchanged recovery plan."
        });
      } catch (error) {
        return res.status(400).json({ message: error.message || "Could not prepare recovery preview." });
      }
    });

  app.post("/api/master-admin/blockchain/reorg-recovery/execute",
    requireAuth, requireRole("master_admin"), async (req, res) => {
      let approvalId = String(req.body.approvalId || "");
      try {
        const ready = await chain.assertReady();
        assertRootMasterAdmin(db, req.user.id, ready);
        const approval = db.prepare("SELECT * FROM blockchain_recovery_approvals WHERE id=?").get(approvalId);
        if (!approval || Number(approval.approvedBy) !== Number(req.user.id)) {
          return res.status(404).json({ message: "Recovery approval not found for this Master Admin." });
        }
        if (approval.state !== "READY" || new Date(approval.expiresAt) <= new Date()) {
          return res.status(409).json({ message: "Recovery approval is expired or has already been used." });
        }
        const operationIds = JSON.parse(approval.operationIdsJson);
        const expectedPhrase = "REVERSE " + operationIds.length + " OPERATIONS";
        if (String(req.body.confirmation || "") !== expectedPhrase) {
          return res.status(400).json({ message: "Confirmation phrase does not match the exact operation count." });
        }
        const signedMessage = approvalMessage({
          id: approval.id, planDigest: approval.planDigest, chainId: approval.chainId,
          contractAddress: approval.contractAddress, ancestorBlock: approval.ancestorBlock,
          operationIds
        });
        const signer = chain.verifyWalletMessage(signedMessage, String(req.body.rootSignature || ""));
        if (!signer || signer.toLowerCase() !== ready.masterAdmin.toLowerCase()) {
          return res.status(403).json({ message: "A fresh signature from the immutable Master Admin root wallet is required." });
        }
        if (Number(approval.chainId) !== Number(ready.chainId) ||
            approval.contractAddress.toLowerCase() !== ready.cfg.contractAddress.toLowerCase()) {
          return res.status(409).json({ message: "The active chain or contract changed after preview. Generate a new preview." });
        }
        const currentPlan = buildReorgRecoveryPlan(db, {
          operationIds, chainId: approval.chainId,
          contractAddress: approval.contractAddress, ancestorBlock: approval.ancestorBlock
        });
        if (digest(currentPlan) !== approval.planDigest) {
          return res.status(409).json({ message: "Recovery plan changed after preview. No changes were made; generate a new preview." });
        }
        const claim = db.prepare("UPDATE blockchain_recovery_approvals SET state='EXECUTING' WHERE id=? AND state='READY' AND approvedBy=?")
          .run(approvalId, req.user.id);
        if (claim.changes !== 1) return res.status(409).json({ message: "This approval is already being executed or has been used." });

        try {
          const result = await recoverOrphanedOperations(db, ready.provider, {
            operationIds, chainId: approval.chainId,
            contractAddress: approval.contractAddress,
            ancestorBlock: approval.ancestorBlock,
            finalityDepth: Math.max(
              Number(process.env.BLOCKCHAIN_RECOVERY_FINALITY_DEPTH || ready.cfg.confirmations || 12),
              Number(req.body.finalityDepth || 0)
            ),
            maxScanBlocks: Math.min(10000, Math.max(1, Number(req.body.maxScanBlocks || 5000)))
          });
          db.prepare("UPDATE blockchain_recovery_approvals SET state='CONSUMED',executedAt=CURRENT_TIMESTAMP,resultJson=? WHERE id=? AND state='EXECUTING'")
            .run(JSON.stringify(result), approvalId);
          return res.json({ message: "Canonical orphan proofs passed and the approved recovery completed.", result });
        } catch (error) {
          db.prepare("UPDATE blockchain_recovery_approvals SET state='READY' WHERE id=? AND state='EXECUTING'").run(approvalId);
          throw error;
        }
      } catch (error) {
        return res.status(400).json({ message: error.message || "Recovery execution failed safely." });
      }
    });
}

module.exports = { mountBlockchainRecoveryAdminRoutes, validateOperationIds, digest, approvalMessage, assertRootMasterAdmin };
