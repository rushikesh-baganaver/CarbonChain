# Stage 2 Engineering Plan: Canonical-Chain Reorganisation Reconciliation

**Status:** Design and CI-preparation checkpoint  
**Base:** `hardening/stage-1-governance-provisioning`  
**Working branch:** `hardening/stage-2-reorg-reconciliation`  
**Safety boundary:** This work does not deploy contracts, enable blockchain mode, merge branches, or change the Master Admin governance model.

## 1. Why this stage exists

The current indexer can detect a reorganisation by comparing the saved hash at its last indexed block with the provider's canonical block hash. It searches backward for a common ancestor (up to 2,000 blocks), then calls `rollback()`.

The current rollback implementation reverses portfolio movements only for indexer rows with status `APPLIED`. CarbonChain-managed transactions are recorded as `APP_MANAGED` so the indexer does not apply their transfer a second time. However, the confirmation endpoint has already reconciled those operations into application tables. When the chain later reorganises and removes one of those transactions, the current rollback deletes its indexer event without reversing the corresponding application-side effects or changing the operation's `CONFIRMED` status.

That can leave SQLite representing a transaction as confirmed even though the transaction is no longer part of the canonical chain. This is a consistency and auditability defect. Do not attempt to fix it by simply treating `APP_MANAGED` as `APPLIED`: the application confirmation path changes more than portfolio balances.

## 2. Source observations from Stage 1

Reviewed files on the Stage 1 base:

- `server/blockchain-indexer.js`
- `server/blockchain-routes.js`
- `server/test/blockchain-indexer.test.js`
- `.github/workflows/ci.yml`

Observed facts:

1. Indexer event rows retain chain ID, contract address, block number/hash, transaction hash, log index, item index, event name, token ID, from/to addresses, amount, status and mapped user IDs.
2. `applyTransfer()` identifies a managed transaction by `blockchain_operations.txHash` with status `CONFIRMED`, and stores its transfer event as `APP_MANAGED`.
3. The confirmation route stores operation status, transaction hash, chain ID, block number and event log index.
4. Confirmation-side effects are operation-specific. Examples include project registration/verification state, issuance and portfolio creation, marketplace portfolio and inventory changes plus trade rows, and retirement request/ledger/project updates.
5. The current indexer test suite covers external transfer application, duplicate detection, review quarantine, and avoiding double-application of a confirmed CarbonChain operation. It does not currently exercise an app-managed transaction being removed by a reorg.
6. The current CI push-branch allowlist did not include a Stage 2 branch. This branch adds its own explicit entry so its test runs are visible.

## 2.1 Confirmation write-set inventory (source-mapped)

The successful confirmation route was mapped operation-by-operation before designing the journal. The following tables are directly written by the current confirmation handler; `blockchain_operations` is updated for every successful operation with its confirmed receipt coordinates.

| Operation type | Application tables written by confirmation | Reorg dependency concerns |
|---|---|---|
| `PROJECT_REGISTRATION` | `projects`, `blockchain_operations` | Registration reference and token ID can be prerequisites for issuance and verification. Reverse only if no surviving dependent operation uses them. |
| `PROJECT_VERIFICATION` | `projects`, `blockchain_operations` | Verification state may gate issuance; preserve later state transitions and audit history. |
| `APPROVAL` | `blockchain_operations` | Approval is an on-chain wallet/operator permission. Do not invent a local approval state or reverse unrelated wallet state. |
| `ROLE_UPDATE` | `blockchain_operations` | Chain role state is governed by Master Admin. Reorg recovery must not grant/revoke roles itself; canonical chain replay and governance checks remain authoritative. |
| `ISSUANCE_CAP` | `blockchain_operations` | Cap is an on-chain governance setting. Do not synthesize a local cap or override a later Master Admin action. |
| `ISSUANCE` | `carbon_credits`, `credit_price_history`, `portfolio`, `projects`, `blockchain_operations` | New credit batch, initial price history and owner holding are created. Later trades, retirements, price changes or external transfers can depend on these rows. |
| `MARKET_TRANSFER` | `portfolio` (seller and buyer), `carbon_credits`, `trades` (seller and buyer), `blockchain_operations` | Availability is decremented and two trade rows are created. Later transfers/retirements or price/listing changes make blind restoration unsafe. |
| `RETIREMENT` | `portfolio`, `retirements`, `projects`, `retirement_requests`, `blockchain_operations` | Retirement ledger rows, project totals/status, request completion and holder balance change together. A completed retirement may have downstream reporting references. |
| `PLATFORM_CONTROL` | `blockchain_operations` | Pause state is on-chain. Recovery must not bypass Master Admin control or directly force the platform state. |

A reverted transaction follows a separate failure path: it updates `blockchain_operations` and may change a pending project registration or verification status to `FAILED`. This path also needs explicit journal/audit treatment if the project lifecycle status is to be restored after a later reorg of the receipt itself.

**Journal implication:** a single generic portfolio delta is insufficient. The journal needs typed, row-scoped before/after images for every written record, including row identity and absence/presence for inserted/deleted rows. It must also capture dependency/version checks so a rollback cannot erase later valid activity. For trade and retirement ledger inserts, the journal must preserve the exact inserted row IDs and distinguish immutable audit evidence from reversible operational state. Where dependencies exist, recovery should quarantine the full dependent set unless the canonical replay plan proves a safe reverse/replay order.

## 3. Required correctness properties

The implementation must satisfy all of the following:

- **Canonical truth:** A database operation must not remain represented as successfully confirmed when its receipt is no longer canonical.
- **No blind reversal:** Do not infer a complete undo from the ERC-1155 transfer event alone. Reconciliation can affect several related records.
- **Atomicity:** Updating operation status, reversing/rebuilding related application records, updating indexer rows and moving the indexed cursor must be one SQLite transaction per reorg recovery unit.
- **Idempotency:** Re-running recovery for the same detected reorg must not reverse an effect twice.
- **Ordering:** Reverse affected operations in descending canonical execution order; replay canonical operations in ascending order.
- **Conflict safety:** If later non-chain application activity makes an automatic reversal unsafe, quarantine the affected operation and dependent records for explicit review rather than guessing.
- **Auditability:** Preserve the transaction hash, old block reference, reorg detection time, reason, and recovery outcome. Do not erase the evidence needed to explain what happened.
- **Bounded recovery:** If no common ancestor is found inside the configured recovery window, stop safely and require manual recovery. Never silently reset the cursor to genesis.
- **Governance invariant:** Master Admin remains the only authority for blockchain role delegation/revocation and pause control. Reorg recovery must not grant roles or bypass governance.

## 4. Proposed implementation direction

### 4.1 Add an operation-effect journal

Before implementing automatic rollback, introduce a durable journal for application-side effects produced by a confirmed blockchain operation. The journal should identify the operation and its chain/contract/transaction/block/log coordinates, record a versioned description of affected records and their before/after state, and track whether the effect is applied, reversed, replayed, or quarantined.

The exact schema should be finalized after mapping every operation type and its write set. Prefer explicit typed records or a versioned JSON snapshot with strict validation over an opaque snapshot that cannot be safely restored. Never store secrets, wallet private keys, or signatures in this journal.

### 4.2 Make confirmation journal-aware

The confirmation route should create the journal entry in the same SQLite transaction as the application-side reconciliation and the operation's `CONFIRMED` update. A confirmed operation without a valid journal entry must be treated as legacy/unreversible and quarantined if its block is removed.

### 4.3 Make reorg recovery operation-aware

When a common ancestor is found:

1. Collect all affected indexer events and confirmed operations for the same chain/contract above the ancestor.
2. Include every operation type, not only `MARKET_TRANSFER` or ERC-1155 transfer logs. Registration, verification, issuance, cap, role update, approval, market transfer, retirement and platform control may have distinct side effects.
3. Validate that journal entries exist, are complete, and that current rows still match the expected post-confirmation state.
4. Reverse safe effects in descending order. Mark the old operation outcome as orphaned/reorged or review-required using an explicit state transition. Preserve the original transaction hash and block metadata in the audit record.
5. Remove or mark orphaned indexer event/block rows only after the database effects are handled.
6. Move the indexer cursor to the common ancestor in the same transaction.
7. Scan the new canonical chain from ancestor + 1 and replay its events/operations exactly once.
8. If any effect is ambiguous, quarantine the recovery set and stop advancing the cursor rather than producing a partially reconciled ledger.

This is a design direction, not permission to implement blind generic SQL restoration. The write set and dependency rules must be mapped operation-by-operation first.

### 4.4 Legacy operations

Existing confirmed operations do not have a reorg-effect journal. Do not fabricate a before-image from current state. If a legacy confirmed operation is orphaned, mark it for manual reconciliation and prevent dependent workflows from treating it as canonical until reviewed.

## 5. Test plan and acceptance criteria

Add deterministic in-memory SQLite tests with a mocked provider/chain adapter. Do not require a live RPC endpoint or wallet.

Minimum regression coverage:

1. Existing external `APPLIED` transfer is reversed once when its block is removed.
2. Existing `APP_MANAGED` transfer is not double-applied during indexing.
3. A journaled app-managed marketplace transfer is reversed with portfolio, available inventory and trade rows restored consistently.
4. A journaled retirement is reversed consistently across portfolio, retirement ledger, retirement request, project totals and project status.
5. A journaled issuance is reversed consistently across token batch, portfolio, price history and project tokenization state, subject to dependency constraints.
6. Project registration and verification state is reverted only when no later dependent canonical operation makes that unsafe.
7. Role/pause/approval operations update their operation/audit state without inventing application-side role grants.
8. Multiple orphaned operations are reversed in descending order and canonical replacements replay in ascending order.
9. Repeated recovery is idempotent.
10. Missing or malformed journal data causes quarantine and no partial rollback.
11. A later local mutation conflict causes quarantine rather than destructive overwrite.
12. Reorg beyond the recovery window stops safely and leaves an explicit recovery error.
13. A normal scan with no reorg remains behaviorally unchanged.
14. The indexer cursor, block hashes, events, operations and business records remain transactionally consistent after injected failures.

Acceptance requires:
- New regression tests fail before the fix and pass after it.
- Full backend test suite passes.
- Solidity tests pass unchanged unless contract changes are justified separately.
- CI passes on this isolated Stage 2 branch.
- Diff is reviewed for data-loss, idempotency and governance regressions.
- Blockchain remains disabled; no deployment or merge occurs as part of Stage 2.

## 6. Related issues to address after the reorg foundation

These are separate workstreams and should not be mixed into the first reorg patch:

- **Marketplace inventory:** external wallet transfers currently update portfolio balances but do not reconcile `carbon_credits.availableCredits` or listing availability. Define ownership and listing semantics before updating inventory.
- **Integer precision:** some `Number(item.amount)` and SQLite REAL accounting paths cannot safely represent arbitrary ERC-1155 uint256 quantities. Introduce a string/BigInt-safe amount strategy with explicit database migration and API serialization.
- **Authorization coverage:** test each of the seven operational roles and revocation paths independently, including batch ERC-1155 paths and retirement operator revocation.

## 7. Non-negotiable project constraints

- Master Admin remains supreme.
- Only Master Admin controls delegation/revocation and platform pause/unpause.
- Do not run the Master Admin provisioning script; the account is already provisioned.
- Do not enable blockchain, configure public RPC deployment, deploy contracts, or merge to `main`.
- Preserve local databases, backups, dependencies and any uncommitted local work.
- Never claim tests passed unless they were actually run and the output was inspected.

## 2.2 Intent-time and submission-time write-set inventory (source-mapped)

The confirmation write set is not the complete lifecycle write set. The route source was also traced from each intent creation through wallet submission and receipt confirmation. The following writes occur **before** a transaction is confirmed and therefore must not be confused with canonical-chain effects.

| Intent / operation | Writes before confirmation | Journal and recovery treatment |
|---|---|---|
| All operation types via `saveOp()` | Inserts one `blockchain_operations` row with operation type, requester, wallet, serialized payload, project/token/quantity references and initial `PENDING` status. | Treat this row as the durable operation/intent record. A journal entry for confirmed effects must reference this exact operation ID; do not snapshot secrets or signatures from payloads. |
| Transaction submission (all operation types) | Changes the operation from `PENDING` to `SUBMITTED`, records transaction hash and chain ID. | This is lifecycle metadata, not a business-table effect. Preserve submitted hash/chain metadata as audit evidence even if the receipt is later orphaned. |
| `PROJECT_REGISTRATION` | Sets `projects.blockchainProjectRef`, `blockchainRegistrationStatus='PENDING'`, chain ID and contract address. | These fields are intent-time state. On failure/orphan recovery, restore only if the row still matches the exact expected pending/confirmed version and no later registration attempt or dependent operation superseded it. |
| `PROJECT_VERIFICATION` | Sets `projects.blockchainVerificationStatus='PENDING'` and `blockchainVerificationHash`. | Preserve the prior verification status/hash in the journal. A later review or retry can make blind restoration unsafe. |
| Holder-signed `MARKET_TRANSFER` | Inserts a `notifications` row for the seller, indicating that the transfer needs the seller's wallet signature. | Notification is an application-side intent artifact, not proof of a transfer. Preserve it as audit/history or mark it stale; do not delete it as if it were a confirmed trade. |
| `RETIREMENT` (holder-signed or delegated operator) | Sets `retirement_requests.retirementReference` and `onchainReference` before the burn is submitted. | Capture both prior values and the new values. Restore only with row/version checks; request approval and status may have changed independently. |
| `ROLE_UPDATE`, `PLATFORM_CONTROL`, `APPROVAL`, `ISSUANCE_CAP`, `ISSUANCE`, delegated `MARKET_TRANSFER` | Apart from the shared `blockchain_operations` insert, no additional business-table write was found at intent creation. | Do not invent local role, pause, approval, cap, issuance, or ownership changes before the matching receipt is confirmed. |

Wallet challenge creation, verified wallet linking/unlinking, and wallet verification metadata also write `blockchain_wallet_challenges` / `blockchain_wallets`. These are identity/linkage workflows rather than effects of a particular confirmed blockchain operation. They should remain outside an operation-effect rollback unless a separately specified wallet-linking transaction is introduced.

### Failed receipt path

When a submitted transaction is mined but reverts, the route:
- updates the matching `blockchain_operations` row to `FAILED`, retaining transaction hash, chain ID and block number;
- for `PROJECT_REGISTRATION`, changes `projects.blockchainRegistrationStatus` from `PENDING` to `FAILED` only when it is still pending;
- for `PROJECT_VERIFICATION`, changes `projects.blockchainVerificationStatus` from `PENDING` to `FAILED` only when it is still pending;
- does not apply the successful confirmation business effects.

A failed receipt can itself be removed by a later chain reorganisation. The failed operation's status and the conditional project status changes therefore need an explicit journal/audit record too. Reorg handling must not simply set a failed project back to pending: it must verify that the project still has the exact failure-derived state and that no later intent or human workflow superseded it. Keep the reverted transaction's receipt metadata as audit evidence.

### Combined lifecycle inventory conclusion

The effect journal must cover three distinct classes without conflating them:

1. **Intent preparation effects:** pending project fields, retirement reference fields and seller notification rows, plus the operation row itself.
2. **Submission/receipt lifecycle metadata:** submitted/failed/confirmed operation status and transaction coordinates.
3. **Confirmed business effects:** the operation-specific confirmation write sets in Section 2.1.

The journal should record the exact operation ID, operation type, chain ID, contract address, transaction hash, block number, event log index, schema/version, and typed row-scoped before/after images for every mutable business row touched across these phases. Inserted rows need their exact primary keys and an explicit before-state of "absent"; deleted rows need their full before-image. Recovery must preserve immutable audit evidence and must quarantine when row versions, dependent operations, or later user activity prevent a provably safe reverse/replay. The journal itself must be written atomically with each relevant phase, not retroactively reconstructed from current database state.