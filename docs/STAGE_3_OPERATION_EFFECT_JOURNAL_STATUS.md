# Stage 3 Operation-Effect Journal: Implementation Status

## Scope

This branch implements lifecycle journal capture for project registration, project verification, issuance-cap preparation, role delegation, platform control, holder approval, credit issuance, marketplace transfers, and retirements. Reorganisation recovery is a deliberate, Master Admin-approved operation. The indexer remains fail-closed for app-managed operations and never performs an automatic reversal.

## Implemented

- Added `blockchain_operation_journals`, a versioned journal header keyed uniquely to a blockchain operation.
- Added `blockchain_operation_effect_rows`, storing ordered, typed, phase-specific before/after images, field masks, hashes, and dependency groups.
- Added a strict table/column allowlist. Journal payloads are data and are not used to construct SQL identifiers.
- Added journal helper tests for versioning, row images, allowlist rejection, receipt-coordinate recording, and transaction rollback.
- Retained the database-level lifecycle integration test for intent, submission, confirmation, and transaction rollback.
- Integrated journal capture for `PROJECT_REGISTRATION`:
  - Intent preparation: operation creation and project pending fields are written with the intent effect in one SQLite transaction.
  - Submission: operation submission metadata is journaled atomically.
  - Successful confirmation: project registration fields, operation confirmation metadata, and journal receipt coordinates are written atomically.
  - Reverted receipt: failure-derived operation and project registration state are journaled atomically.
- Integrated journal capture for `ISSUANCE_CAP`:
  - Intent creation: Master Admin-only cap preparation and operation insertion are captured atomically as an INSERT effect.
  - Submission: operation submission metadata is journaled atomically.
  - Successful confirmation: the exact `ProjectIssuanceCapSet` event is checked against the prepared token ID, cap, and Master Admin wallet; operation confirmation fields and receipt coordinates are journaled atomically.
  - Reverted receipt: operation failure fields and receipt coordinates are journaled atomically.
  - Added route-level tests for intent capture, intent rollback, submission, successful confirmation, reverted receipt, and confirmation rollback.

- Integrated journal capture for `ROLE_UPDATE`, `PLATFORM_CONTROL`, and `APPROVAL`:
  - Intent operation INSERT effects are captured atomically.
  - Submission status, transaction hash, chain ID, and update timestamp are journaled atomically.
  - Successful confirmation requires an exact `OperationalRoleUpdated`, `PlatformPauseChanged`, or `ApprovalForAll` event before confirmation metadata and receipt coordinates are journaled.
  - Reverted receipts journal operation failure state and receipt coordinates atomically.
  - Role delegation and platform pause/unpause remain Master Admin-only. Holder approval remains holder-authorized and separate from Master Admin delegation.

- Integrated journal capture for `ISSUANCE`:
  - Intent and submission operation metadata are journaled atomically.
  - Successful confirmation requires an exact `CreditsIssued` event matching recipient, token ID, quantity, and issuer.
  - Credit batch, initial price-history row, owner portfolio row, project tokenization fields, operation confirmation and receipt coordinates are journaled in one SQLite transaction.
  - Reverted receipts journal operation failure without creating local credit records.
  - Route tests cover successful reconciliation, intent rollback, reverted receipts, and injected confirmation-journal failure rollback.

- Integrated journal capture for `PROJECT_VERIFICATION`:
  - Intent preparation: operation creation and project verification state/hash changes are captured in one SQLite transaction.
  - Submission: operation submission metadata is journaled atomically.
  - Successful confirmation: project verification state, verification metadata, operation confirmation fields, and receipt coordinates are journaled atomically.
  - Reverted receipt: failure-derived operation and project verification changes are journaled atomically.
- Added Express route-level tests for registration and verification lifecycles, including intent, submission, successful confirmation, reverted receipt handling, and injected journal-write failures/rollback. Registration route tests additionally cover mismatched calldata, mismatched receipt hash, unauthorized transaction sender, and missing registration event.
- Added a lifecycle dependency map covering the remaining operation types and identifying recovery hazards/dependency groups.
- Integrated journal capture for `MARKET_TRANSFER` (holder-signed and delegated):
  - Intent creation and submission are journaled; the holder-signed flow also captures the seller notification insert in the same transaction as the operation intent.
  - Successful confirmation captures seller portfolio decrement and possible row deletion, buyer portfolio update/insert, credit availability decrement, both trade inserts, operation confirmation and receipt coordinates in one SQLite transaction.
  - Reverted receipts journal the failed operation without applying portfolio, inventory or trade changes.
  - Added route-level tests for holder-signed and delegated transfer reconciliation, full effect ordering, seller-row deletion, buyer-row insertion, reverted receipts, mismatched events and injected intent journal failure.
- Integrated journal capture for `RETIREMENT` (holder-signed and delegated intent preparation):
  - Intent creation and retirement-request reference updates are captured atomically; submission and reverted-receipt operation state are journaled.
  - Successful confirmation captures holder portfolio decrement and possible deletion, retirement ledger insertion, project retired-credit/status changes, retirement-request completion, operation confirmation and receipt coordinates in one SQLite transaction.
  - Added route-level tests for holder-signed and delegated retirement reconciliation, reverted receipts, mismatched events and injected confirmation-journal failure rollback.
- Expanded the strict table/column allowlist to cover the marketplace and retirement business rows, including inserted/deleted rows and their before-images.
- Added stable cross-operation dependency groups to operation intents and business effects: project, token, per-holder portfolio, price history, trade, retirement request, role, platform control and holder/operator approval. The recovery planner can now identify later confirmed operations that depend on the same logical asset or governance state.
- Added a legacy-schema migration integration test that mounts the blockchain routes against an isolated in-memory legacy database, verifies existing project/credit/request/trade records are preserved, checks required additive columns and foreign keys, and repeats the migration to verify idempotency.
- Added a read-only reorganisation recovery planner:
  - Validates operation IDs, chain identity, common-ancestor boundary, operation/header receipt-coordinate agreement, supported journal schema, complete intent/submission/confirmation lifecycle coverage, contiguous effect sequences, allowlisted tables/columns, complete DELETE before-images and SHA-256 hashes.
  - Simulates effects in reverse canonical order and compares current database rows with each recorded after-image before proposing restoration.
  - Detects later confirmed operations sharing dependency groups, later legacy operations without journals, missing dependency coverage and incomplete receipt coordinates; unsafe plans are rejected.
  - Preserves operation, notification, price-history, trade and retirement audit rows in the plan rather than proposing blind deletion.
  - Requires external canonicality proof and is explicitly `PLAN_ONLY` with automatic apply disabled; it performs no database writes and is not connected to automatic recovery.
- Hardened indexer reorganisation quarantine to include all confirmed CarbonChain operations on the affected chain above the common ancestor, including operations without ERC-1155 transfer logs and legacy operations without journal headers. The indexer preserves its cursor and block/event history when any managed operation requires review.
- Added recovery-planner tests for clean reverse ordering, dependent-operation conflicts, later-operation conflicts, tampered journal hashes, missing journals and common-ancestor boundaries.
- Added indexer tests proving non-transfer and legacy confirmed operations are quarantined even when no transfer event was indexed.
- Extended reorg quarantine to reverted-receipt operations whose receipt blocks are removed. Reverted receipts without a canonical event log index are quarantined for manual review; the recovery planner rejects incomplete coordinates rather than guessing an execution order.
- Delegated transfer and retirement intent journals also record the required Master Admin role and holder/operator approval dependency groups. A later canonical delegated operation therefore blocks unsafe reversal of the permission/approval operation it depended on.
- Added the Stage 3 branch to the CI push trigger and included backend syntax checking and the complete backend test suite in application checks.

## Deliberate limits

- Recovery is not exposed through an application/admin endpoint and is not run automatically by the indexer. The executor is a controlled library capability requiring explicit operation IDs, ancestor, chain/contract identity and finalized orphan proofs.\n- Transfer-event replay resumes through the existing indexer after a proven recovery. Non-transfer app-managed operations that reappear after recovery are not automatically replayed; they are retained for manual review.
- `ISSUANCE_CAP`, `ROLE_UPDATE`, `PLATFORM_CONTROL`, and `APPROVAL` currently journal operation lifecycle metadata only. Their external chain state is not represented as mutable local business rows.
- Marketplace transfer and retirement capture now covers the local confirmation write sets, but safe restoration across later dependent operations has not been implemented.
- The recovery planner remains read-only. The separate executor now performs transactional restoration only after canonical orphan proof. There is not yet a complete event/reconciliation replay engine for every non-transfer operation type.
- The planner preserves operation/trade/retirement audit rows; a future executor must add explicit reorg-review state for those rows instead of deleting evidence.
- The journal helper remains a capture primitive, not a general-purpose safe restore engine.
- The uploaded alternate marketplace and retirement contracts have not been imported or deployed.
- Blockchain remains disabled. No deployment, merge, or governance change was performed.

## Required next work

1. Run the migration and recovery integration suite against a separately copied version of the user's actual Windows SQLite database. Never run experimental migration work against the original database.
2. Add full event-specific reconciliation for non-transfer operations (project registration/verification, cap changes, role updates, pause/unpause, issuance and retirement) so canonical re-inclusion can be reviewed and reconciled without guessing.
3. Add browser-level UI for the Master Admin preview/approval endpoints; the secured API workflow is implemented, but no dashboard controls have been added.
4. Add a complete forked-chain end-to-end test that spans detection, quarantine, canonical orphan proof, Master Admin approval, transactional restoration, indexer rewind, re-inclusion quarantine and audit retention.
5. Review the uploaded marketplace and retirement designs separately, preserving the immutable Master Admin authority model.

## Verification status

GitHub Actions run #376 (`48362122951`) for commit `8f1e6aeef34e6f026ab66f5a1fe8b12fef6c7f10` completed successfully.

GitHub Actions run #381 (`48362977723`) for commit `41161154351179b09a961bc2697ec47241390906` also completed successfully.

GitHub Actions run #385 (`48363945130`) for commit `64433f01e60f814f2a27f44e4bb5707c177888ad` completed successfully. All three jobs passed, including the backend test suite executed in the backend syntax-check step, Oracle unit tests, Solidity compilation, and contract governance/lifecycle tests. All three jobs passed:
GitHub Actions run #438 (`48371892758`) for commit `3bb77aa7cd033bf65b41c43d85111b4621db0626` passed all three jobs after delegated role/approval dependency coverage was added.

GitHub Actions run #447 (`48372417976`) for commit `fbbe98462654b7fdc96d82a0dce645f9d8843988` also passed all three jobs. This run includes the read-only recovery planner's complete lifecycle checks and the expanded planner conflict/rollback test suite.

- `application-checks`: backend dependency installation, backend JavaScript syntax check, frontend dependency installation, frontend build, and the configured backend test command.
- `python-oracle-tests`: Oracle unit tests.
- `blockchain-contract-tests`: blockchain dependency installation, Solidity compilation, and contract governance/lifecycle tests.

This confirms the configured CI checks passed for the recorded commit. It does not establish that the user's existing Windows SQLite database has been migrated or that the system is production-ready. The migration test uses an isolated in-memory legacy-schema fixture; a separately copied real database still needs a local migration check. Do not treat this work as permission to enable blockchain, deploy, or change governance.


## Latest Stage 3 additions (December 2026)

- Receipt verification and finalized orphan-proof scanning are implemented as separate modules.
- Transactional restoration is implemented in `blockchain-operation-recovery-executor.js`; it requires a verified proof callback for each operation and re-runs the planner within the write transaction.
- The executor retains operation, trade, retirement, notification and price-history audit evidence; restores only journaled app rows; and updates recovery incident and indexer checkpoint state atomically.
- The indexer can replay a reversed transfer-event key. If an app-managed transaction reappears after recovery, it is quarantined again rather than double-applying portfolio balances.
- Added `blockchain-recovery-admin-routes.js` and mounted it in `server/server.js`. The Master Admin can create a ten-minute preview and execute only that exact plan with an exact-count confirmation phrase. Approvals are user-bound, chain/contract-bound, digest-bound, one-use, and retained in an audit table.
- Recovery approval checks both the authenticated account role and the linked immutable contract Master Admin wallet. Admins and Reviewers cannot invoke the endpoints.
- The execute route rechecks the plan before claiming approval, enforces the configured minimum finality depth (default 12 unless explicitly configured), caps the scan window, and invokes the canonical orphan proof scanner before the transactional executor. The approval message is displayed by the preview endpoint and must be signed by the Master Admin root wallet before execution.
- Added indexer detection for canonical re-inclusion of every previously reversed operation, including non-transfer operations. Such operations are re-quarantined with the original common ancestor retained; no local business projection is automatically replayed.
- The recovery executor preserves the original blockchain operation row's transaction hash, chain ID, block number and log index as durable audit coordinates while reversing only journaled business projections. This is required for later re-inclusion detection.
- This workflow is an API capability, not a completed dashboard. Do not run it against the user's live database; a separate copied-database migration/recovery test and a full forked-chain E2E test remain required.


### Latest verification

GitHub Actions run #487 (run ID `48375830476`) for commit `f6e5d5ab92bbe215fcb2ed718adfcfe507640877` completed successfully. All three jobs passed:
- `application-checks`: backend syntax and full backend tests, frontend dependency installation and production build.
- `python-oracle-tests`: Oracle unit tests.
- `blockchain-contract-tests`: Solidity compilation and governance/lifecycle contract tests.

The passing application checks include the Master Admin recovery approval safeguards, transaction-coordinate preservation, canonical re-inclusion quarantine, and the recovery/re-inclusion integration test. This still does not replace a copied real-database migration test or a forked-chain end-to-end test.
