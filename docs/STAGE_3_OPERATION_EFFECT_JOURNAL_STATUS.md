# Stage 3 Operation-Effect Journal: Implementation Status

## Scope

This branch implements journal capture for project registration, project verification, issuance-cap preparation, role delegation, platform control, holder approval, and credit issuance operations. It does not enable automatic reorg reversal. The indexer remains fail-closed for app-managed operations.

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
- Added the Stage 3 branch to the CI push trigger and included backend syntax checking and the complete backend test suite in application checks.

## Deliberate limits

- No automatic rollback or replay is enabled.
- `MARKET_TRANSFER` and `RETIREMENT` business effects are not yet journaled. Issuance-cap, role-update, platform-control, and approval currently journal operation metadata only, not external chain state as local business rows.
- Other operation types retain their existing behavior. Their reorg handling remains quarantine/manual review.
- The current journal helper is an initial schema and capture primitive, not yet a general-purpose safe restore engine.
- The uploaded alternate marketplace and retirement contracts have not been imported or deployed.
- Blockchain remains disabled. No deployment, merge, or governance change was performed.

## Required next work

1. Verify the migration against a separately copied version of the user's existing Windows SQLite database. Never run experimental migration work against the original database.
2. Add and run dedicated route-level tests for `ROLE_UPDATE`, `PLATFORM_CONTROL`, and `APPROVAL`, including intent, submission, confirmation, revert, event mismatch and injected journal-write failure.
3. Implement marketplace transfer and retirement journaling only after dependency-aware, compare-before-restore conflict handling is designed and tested.
5. Implement safe recovery/replay only after the relevant operation types have complete lifecycle coverage and conflict tests.
6. Review the uploaded marketplace and retirement designs separately, preserving the immutable Master Admin authority model.

## Verification status

GitHub Actions run #376 (`48362122951`) for commit `8f1e6aeef34e6f026ab66f5a1fe8b12fef6c7f10` completed successfully.

GitHub Actions run #381 (`48362977723`) for commit `41161154351179b09a961bc2697ec47241390906` also completed successfully.

GitHub Actions run #385 (`48363945130`) for commit `64433f01e60f814f2a27f44e4bb5707c177888ad` completed successfully. All three jobs passed, including the backend test suite executed in the backend syntax-check step, Oracle unit tests, Solidity compilation, and contract governance/lifecycle tests. All three jobs passed:
- `application-checks`: backend dependency installation, backend JavaScript syntax check, frontend dependency installation, frontend build, and the configured backend test command.
- `python-oracle-tests`: Oracle unit tests.
- `blockchain-contract-tests`: blockchain dependency installation, Solidity compilation, and contract governance/lifecycle tests.

This confirms the configured CI checks passed for the recorded commit. It does not establish that the user's existing Windows SQLite database has been migrated or that the system is production-ready. The migration test uses an isolated in-memory legacy-schema fixture; a separately copied real database still needs a local migration check. Do not treat this work as permission to enable blockchain, deploy, or change governance.
