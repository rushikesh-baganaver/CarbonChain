const {
  TABLE_COLUMNS,
  SCHEMA_VERSION,
  digest
} = require("./blockchain-operation-journal");

const PHASES = new Set(["INTENT", "SUBMISSION", "CONFIRMATION", "FAILURE"]);

function stable(value) {
  if (Array.isArray(value)) return value.map(item => JSON.parse(stable(item)));
  if (value && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(value).sort()) sorted[key] = value[key];
    return JSON.stringify(sorted);
  }
  return JSON.stringify(value);
}

function parseJson(value, label) {
  try {
    return value === null ? null : JSON.parse(value);
  } catch (_) {
    throw new Error("Recovery plan rejected malformed " + label + " JSON.");
  }
}

function projection(row, fields) {
  if (row === null) return null;
  return Object.fromEntries(fields.map(field => [field, row[field] ?? null]));
}

function rowIdentity(tableName, rowKey) {
  return tableName + ":" + stable(rowKey);
}

function validateImage(image, fields, label) {
  if (image === null || typeof image !== "object" || Array.isArray(image)) {
    throw new Error("Recovery plan rejected invalid " + label + " row image.");
  }
  const keys = Object.keys(image).sort();
  if (JSON.stringify(keys) !== JSON.stringify([...fields].sort())) {
    throw new Error("Recovery plan rejected a " + label + " image that does not match its field mask.");
  }
}

function validateEffect(effect) {
  const allowed = TABLE_COLUMNS[effect.tableName];
  if (!allowed) throw new Error("Recovery plan rejected a non-allowlisted table.");
  const rowKey = parseJson(effect.rowKeyJson, "row key");
  const fields = parseJson(effect.fieldMaskJson, "field mask");
  const before = parseJson(effect.beforeJson, "before image");
  const after = parseJson(effect.afterJson, "after image");

  if (!rowKey || typeof rowKey !== "object" || Array.isArray(rowKey) || !Object.keys(rowKey).length) {
    throw new Error("Recovery plan rejected an invalid row key.");
  }
  const keyFields = Object.keys(rowKey);
  if (keyFields.some(field => !allowed.has(field) || rowKey[field] === null || typeof rowKey[field] === "object")) {
    throw new Error("Recovery plan rejected a row key outside the table allowlist.");
  }
  if (!Array.isArray(fields) || !fields.length || new Set(fields).size !== fields.length ||
      fields.some(field => typeof field !== "string" || !allowed.has(field)) ||
      JSON.stringify(fields) !== JSON.stringify([...fields].sort())) {
    throw new Error("Recovery plan rejected an invalid or non-allowlisted field mask.");
  }
  if (!PHASES.has(effect.phase)) throw new Error("Recovery plan rejected an unsupported effect phase.");
  if (!["INSERT", "UPDATE", "DELETE"].includes(effect.effectKind)) {
    throw new Error("Recovery plan rejected an unsupported effect kind.");
  }
  if (effect.effectKind === "INSERT") {
    if (before !== null || after === null) throw new Error("Recovery plan rejected an invalid INSERT image pair.");
    validateImage(after, fields, "after");
  } else if (effect.effectKind === "DELETE") {
    if (before === null || after !== null) throw new Error("Recovery plan rejected an invalid DELETE image pair.");
    validateImage(before, fields, "before");
  } else {
    validateImage(before, fields, "before");
    validateImage(after, fields, "after");
  }

  if (digest({ rowKey, fields, image: before }) !== effect.beforeHash ||
      digest({ rowKey, fields, image: after }) !== effect.afterHash) {
    throw new Error("Recovery plan rejected a journal image hash mismatch.");
  }

  return { rowKey, fields, before, after };
}

function readCurrentRow(db, tableName, rowKey) {
  const columns = db.prepare("PRAGMA table_info(\"" + tableName + "\")").all();
  const actual = new Set(columns.map(column => column.name));
  const keyFields = Object.keys(rowKey);
  if (keyFields.some(field => !actual.has(field))) {
    throw new Error("Recovery plan rejected a row key whose column is missing from the current database.");
  }
  // A table may legitimately have optional CarbonChain columns on older schemas.
  // Only the columns used by this effect must exist.
  const where = keyFields.map(field => "\"" + field + "\"=?").join(" AND ");
  const rows = db.prepare("SELECT * FROM \"" + tableName + "\" WHERE " + where + " LIMIT 2")
    .all(...keyFields.map(field => rowKey[field]));
  if (rows.length > 1) throw new Error("Recovery plan rejected a non-unique row key.");
  return rows[0] || null;
}

function compareCoordinates(a, b) {
  if (a.blockNumber !== b.blockNumber) return Number(a.blockNumber) - Number(b.blockNumber);
  return Number(a.logIndex) - Number(b.logIndex);
}

/**
 * Build a read-only, compare-before-restore plan for a set of app-managed
 * operations removed by a canonical-chain reorganisation.
 *
 * This function never writes to the database. A later, separately reviewed
 * executor must revalidate the plan inside one SQLite transaction.
 */
function buildReorgRecoveryPlan(db, options = {}) {
  const operationIds = options.operationIds;
  const chainId = Number(options.chainId);
  const contractAddress = String(options.contractAddress || "");
  const ancestorBlock = Number(options.ancestorBlock);
  if (!Array.isArray(operationIds) || !operationIds.length ||
      operationIds.some(id => !Number.isSafeInteger(Number(id)) || Number(id) <= 0) ||
      new Set(operationIds.map(Number)).size !== operationIds.length) {
    throw new Error("Recovery plan requires a non-empty, unique list of valid operation IDs.");
  }
  if (!Number.isSafeInteger(chainId) || chainId <= 0 ||
      !Number.isSafeInteger(ancestorBlock) || ancestorBlock < 0 ||
      !/^0x[0-9a-f]{40}$/i.test(contractAddress)) {
    throw new Error("Recovery plan requires a valid chain ID, contract address and ancestor block.");
  }

  const ids = operationIds.map(Number);
  const placeholders = ids.map(() => "?").join(",");
  const headers = db.prepare(
    "SELECT * FROM blockchain_operation_journals WHERE operationId IN (" + placeholders + ")"
  ).all(...ids);
  if (headers.length !== ids.length) throw new Error("Recovery plan rejected an operation with no journal header.");

  const operations = db.prepare(
    "SELECT id,operationType,status,txHash,chainId,blockNumber,logIndex FROM blockchain_operations WHERE id IN (" + placeholders + ")"
  ).all(...ids);
  if (operations.length !== ids.length) throw new Error("Recovery plan rejected an operation missing from the operation ledger.");
  const operationById = new Map(operations.map(operation => [Number(operation.id), operation]));

  for (const header of headers) {
    const operation = operationById.get(Number(header.operationId));
    if (Number(header.schemaVersion) !== SCHEMA_VERSION || header.state !== "APPLIED") {
      throw new Error("Recovery plan rejected an incomplete, quarantined or unsupported journal.");
    }
    if (Number(header.chainId) !== chainId ||
        String(header.contractAddress || "").toLowerCase() !== contractAddress.toLowerCase()) {
      throw new Error("Recovery plan rejected a journal from another chain or contract.");
    }
    if (!header.txHash || header.blockNumber === null || header.logIndex === null ||
        !Number.isSafeInteger(Number(header.blockNumber)) ||
        !Number.isSafeInteger(Number(header.logIndex)) ||
        Number(header.blockNumber) <= ancestorBlock) {
      throw new Error("Recovery plan rejected a journal without valid receipt coordinates above the common ancestor.");
    }
    if (operation.operationType !== header.operationType ||
        String(operation.txHash || "").toLowerCase() !== String(header.txHash).toLowerCase() ||
        Number(operation.chainId) !== chainId ||
        Number(operation.blockNumber) !== Number(header.blockNumber) ||
        Number(operation.logIndex) !== Number(header.logIndex) ||
        !["CONFIRMED", "REORG_REVIEW_REQUIRED"].includes(operation.status)) {
      throw new Error("Recovery plan rejected an operation/header identity or status mismatch.");
    }
  }

  headers.sort((a, b) => compareCoordinates(b, a) || Number(b.operationId) - Number(a.operationId));
  const selectedIds = new Set(ids);
  const selectedIdList = ids;
  const groups = new Map();
  for (const header of headers) {
    const rows = db.prepare(
      "SELECT DISTINCT dependencyGroup FROM blockchain_operation_effect_rows WHERE journalId=? AND dependencyGroup IS NOT NULL"
    ).all(header.id);
    for (const row of rows) {
      if (!groups.has(row.dependencyGroup)) groups.set(row.dependencyGroup, []);
      groups.get(row.dependencyGroup).push(header);
    }
  }

  for (const [group, affectedHeaders] of groups) {
    const external = db.prepare(`
      SELECT DISTINCT j.operationId,j.blockNumber,j.logIndex,j.state
      FROM blockchain_operation_effect_rows e
      JOIN blockchain_operation_journals j ON j.id=e.journalId
      WHERE e.dependencyGroup=?
        AND j.chainId=?
        AND lower(j.contractAddress)=lower(?)
    `).all(group, chainId, contractAddress);
    for (const affected of affectedHeaders) {
      for (const candidate of external) {
        if (selectedIds.has(Number(candidate.operationId))) continue;
        if (candidate.state !== "APPLIED" && candidate.state !== "QUARANTINED") continue;
        if (candidate.blockNumber === null || candidate.logIndex === null ||
            compareCoordinates(candidate, affected) > 0) {
          throw new Error("Recovery plan conflict: a later or unpositioned operation shares dependency group " + group + ".");
        }
      }
    }
  }

  // An unjournaled later operation has no trustworthy dependency map. Fail
  // closed for any such confirmed operation on this chain rather than assuming
  // that its effects are unrelated to the selected recovery set.
  const legacyOperations = db.prepare(`
    SELECT o.id,o.operationType,o.blockNumber,o.logIndex,o.chainId
    FROM blockchain_operations o
    LEFT JOIN blockchain_operation_journals j ON j.operationId=o.id
    WHERE j.id IS NULL
      AND o.status IN ('CONFIRMED','REORG_REVIEW_REQUIRED')
      AND (o.chainId=? OR o.chainId IS NULL)
  `).all(chainId);
  for (const affected of headers) {
    for (const candidate of legacyOperations) {
      if (selectedIds.has(Number(candidate.id))) continue;
      if (candidate.blockNumber === null || candidate.logIndex === null) {
        throw new Error("Recovery plan conflict: a confirmed legacy operation has no complete receipt coordinates.");
      }
      if (compareCoordinates(candidate, affected) > 0) {
        throw new Error("Recovery plan conflict: a later confirmed legacy operation has no dependency journal.");
      }
    }
  }

  const simulatedRows = new Map();
  const steps = [];
  for (const header of headers) {
    const effects = db.prepare(
      "SELECT * FROM blockchain_operation_effect_rows WHERE journalId=? ORDER BY sequence DESC"
    ).all(header.id);
    if (!effects.length) throw new Error("Recovery plan rejected an operation with an empty effect journal.");
    const hasLifecycleEffect = (phase, kind) => effects.some(effect =>
      effect.tableName === "blockchain_operations" && effect.phase === phase && effect.effectKind === kind
    );
    if (!hasLifecycleEffect("INTENT", "INSERT") ||
        !hasLifecycleEffect("SUBMISSION", "UPDATE") ||
        !hasLifecycleEffect("CONFIRMATION", "UPDATE")) {
      throw new Error("Recovery plan rejected an operation without complete intent, submission and confirmation journaling.");
    }
    if (!effects.some(effect => typeof effect.dependencyGroup === "string" && effect.dependencyGroup.length > 0)) {
      throw new Error("Recovery plan rejected an operation without dependency-group coverage.");
    }
    const sequences = effects.map(effect => Number(effect.sequence)).sort((a, b) => a - b);
    if (sequences.some((sequence, index) => sequence !== index + 1)) {
      throw new Error("Recovery plan rejected a journal with missing or non-contiguous effect sequence numbers.");
    }

    for (const effect of effects) {
      const { rowKey, fields, before, after } = validateEffect(effect);
      const tableColumns = db.prepare("PRAGMA table_info(\"" + effect.tableName + "\")").all();
      const actualColumnNames = tableColumns.map(column => column.name);
      const actualColumns = new Set(actualColumnNames);
      if (Object.keys(rowKey).some(field => !actualColumns.has(field)) ||
          fields.some(field => !actualColumns.has(field))) {
        throw new Error("Recovery plan rejected an effect whose database columns are missing.");
      }
      if (effect.effectKind === "DELETE" && actualColumnNames.some(field => !fields.includes(field))) {
        throw new Error("Recovery plan rejected a DELETE effect without a complete before-image.");
      }
      const identity = rowIdentity(effect.tableName, rowKey);
      let current;
      if (simulatedRows.has(identity)) current = simulatedRows.get(identity);
      else current = readCurrentRow(db, effect.tableName, rowKey);

      if (after === null) {
        if (current !== null) throw new Error("Recovery plan conflict: expected deleted row is present.");
      } else {
        if (current === null || stable(projection(current, fields)) !== stable(after)) {
          throw new Error("Recovery plan conflict: current row no longer matches the journal after-image.");
        }
      }

      let restored;
      let action;
      if (effect.effectKind === "INSERT" &&
          ["blockchain_operations", "notifications", "credit_price_history", "trades", "retirements"].includes(effect.tableName)) {
        // These rows are audit evidence or user-visible history. Preserve them;
        // a future executor must mark affected trade/retirement evidence for review.
        restored = current;
        action = "PRESERVE_AUDIT_ROW";
      } else if (effect.effectKind === "INSERT") {
        restored = null;
        action = "DELETE_INSERTED_ROW";
      } else if (effect.effectKind === "DELETE") {
        restored = before;
        action = "RESTORE_DELETED_ROW";
      } else {
        restored = { ...current, ...before };
        action = "RESTORE_BEFORE_IMAGE";
      }
      simulatedRows.set(identity, restored);

      steps.push({
        action,
        operationId: Number(header.operationId),
        operationType: header.operationType,
        txHash: header.txHash,
        blockNumber: Number(header.blockNumber),
        logIndex: Number(header.logIndex),
        phase: effect.phase,
        sequence: Number(effect.sequence),
        tableName: effect.tableName,
        rowKey,
        fieldMask: fields,
        effectKind: effect.effectKind,
        dependencyGroup: effect.dependencyGroup || null,
        expectedAfter: after,
        restoreBefore: before
      });
    }
  }

  return {
    mode: "PLAN_ONLY",
    safeToPlan: true,
    writesPerformed: false,
    automaticApplyEnabled: false,
    canonicalityProofRequired: true,
    ancestorBlock,
    chainId,
    contractAddress,
    operationOrder: headers.map(header => ({
      operationId: Number(header.operationId),
      operationType: header.operationType,
      txHash: header.txHash,
      blockNumber: Number(header.blockNumber),
      logIndex: Number(header.logIndex)
    })),
    effectCount: steps.length,
    preservedAuditEffectCount: steps.filter(step => step.action === "PRESERVE_AUDIT_ROW").length,
    steps
  };
}

module.exports = { buildReorgRecoveryPlan };
