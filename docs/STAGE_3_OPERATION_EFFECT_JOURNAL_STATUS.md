# Stage 3 Operation-Effect Journal: Implementation Status

## Scope

This branch implements the first infrastructure slice of the Stage 3 reorganisation-safety work. It does not enable automatic reorg reversal. The indexer remains fail-closed for app-managed operations.

## Implemented

- Added `blockchain_operation_journals`, a versioned journal header keyed uniquely to a blockchain operation.
- Added `blockchain_operation_effect_rows`, storing ordered, typed, phase-specific before/after images, field masks, hashes, and dependency groups.
- Added a strict initial table/column allowlist. Journal payloads are data and are not used to construct SQL identifiers.
- Added journal helper tests for versioning, row images, allowlist rejection, receipt-coordinate recording, and transaction rollback.
- Added Express route-level tests for registration intent, submission, successful confirmation, and reverted receipt handling using an injected chain adapter and in-memory SQLite database. The tests also cover mismatched calldata, mismatched receipt hash, unauthorized transaction sender, missing registration event, and injected journal-write failures during intent, confirmation, and reverted-receipt processing.
- Retained the database-level lifecycle integration test for intent, submission, confirmation, and transaction rollback.
- Integrated journal capture for the `PROJECT_REGISTRATION` lifecycle:
  - Intent preparation: operation creation and project pending fields are written with the intent effect in one SQLite transaction.
  - Submission: operation submission metadata is journaled atomically.
  - Successful confirmation: project registration fields, operation confirmation metadata, and journal receipt coordinates are written atomically.
  - Reverted receipt: failure-derived operation and project registration state are journaled atomically.
- Added the Stage 3 branch to the CI push trigger and included syntax checking for the journal module. The workflow already runs the complete backend `npm test` suite.

## Deliberate limits

- No automatic rollback or replay is enabled.
- No marketplace, issuance, retirement, role, approval, or platform-control business effects are journaled yet.
- Other operation types retain their existing behavior. Their reorg handling remains quarantine/manual review.
- The current journal helper is an initial schema and capture primitive, not yet a general-purpose safe restore engine.
- The uploaded alternate marketplace and retirement contracts have not been imported or deployed.
- Blockchain remains disabled. No deployment, merge, or governance change was performed.

## Required next work

1. Execute the expanded route-level tests and resolve any failures; then verify the schema migration against an isolated copy of the existing SQLite database.
2. Extend journal capture operation-by-operation only after mapping each complete lifecycle and dependency set.
3. Implement compare-before-restore and dependency-aware recovery only after those operation types have complete tests.
4. Review the uploaded marketplace and retirement designs separately, preserving the immutable Master Admin authority model.

## Verification status

The helper tests, database-level integration test, and expanded Express route-level tests are committed to the isolated branch. GitHub Actions run #376 (`48362122951`) for commit `8f1e6aeef34e6f026ab66f5a1fe8b12fef6c7f10` completed successfully: `application-checks`, `blockchain-contract-tests`, and `python-oracle-tests` all passed. The application job completed backend JavaScript syntax checking, frontend dependency installation, and frontend build. This verifies the CI workflow, but does not establish that the user's existing Windows SQLite database has been migrated. The migration test currently uses an isolated in-memory legacy-schema fixture; a copy of the real database still needs a separate local migration check. Do not treat this work as production-ready or as permission to enable blockchain.
