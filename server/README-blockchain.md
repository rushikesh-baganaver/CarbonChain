# CarbonChain backend blockchain connection

The Express API exposes an authenticated read-only connection check:

`GET /api/blockchain/status`

Configure these optional variables in the server environment:

- `BLOCKCHAIN_ENABLED=true` to enable the connection check.
- `BLOCKCHAIN_RPC_URL` with an EVM JSON-RPC endpoint.
- `BLOCKCHAIN_CHAIN_ID` with the expected numeric chain ID.
- `BLOCKCHAIN_CONTRACT_ADDRESS` with the deployed CarbonCreditToken address.

The endpoint checks the RPC chain ID, current block number, and contract bytecode when an address is configured. It never signs or broadcasts transactions and does not expose private keys.

This is deliberately a read-only first integration step. SQLite remains the application source of truth and all existing project, marketplace, and retirement workflows remain unchanged. On-chain write integration requires a separate design for signer custody, idempotency, transaction-pending states, and reconciliation between the chain and SQLite.

## Transaction history foundation

The backend also creates a `blockchain_transactions` SQLite table for an auditable record of future on-chain operations. Each record has a unique idempotency key, operation, optional project and chain references, a payload hash, optional transaction hash, status, and timestamps.

Supported operations are project registration, project verification, credit issuance, credit transfer, credit retirement, and project deactivation. The state machine is:

- `PENDING`: an operation has been recorded locally but not broadcast.
- `SUBMITTED`: a transaction hash has been recorded.
- `CONFIRMED`: the transaction has been confirmed by the chain adapter.
- `FAILED`: submission or execution failed.

Allowed transitions are `PENDING -> SUBMITTED -> CONFIRMED`, with failure possible from `PENDING` or `SUBMITTED`. Terminal states cannot be reopened. Reusing an idempotency key with a different payload is rejected.

Staff can inspect records through the authenticated, read-only endpoint:

`GET /api/blockchain/transactions?status=CONFIRMED&projectId=42&limit=50&offset=0`

The protected Master Admin root can always access this endpoint. Admins and Reviewers require an explicit active `VIEW_TRANSACTIONS` delegation. Transaction creation and state transitions are internal module operations for now. No API route broadcasts transactions, and no private key or signer is configured.

Transaction records are treated as audit history and are not removed by the existing project-data cleanup presets. They remain visible in the Master Admin database overview. This provides a local record of transaction lifecycle, not proof that an environmental claim is true.

## Master Admin supremacy and delegated permissions

The first registered account is recorded as the protected application Master Admin root. On startup, the server verifies that this account still exists and still has the `master_admin` role; if that integrity check fails, startup stops rather than silently selecting a replacement. The root account cannot be demoted through the account-management API and is excluded from account-cleanup operations.

Only this root account can:
- Assign account roles (User, Reviewer, Admin).
- Grant or revoke individual blockchain permissions.
- Inspect the complete blockchain governance audit history.
- Access all transaction records without a delegation.

The available individual delegations are `PROJECT_REGISTER`, `PROJECT_VERIFY`, `CREDIT_ISSUE`, `CREDIT_TRANSFER`, `CREDIT_RETIRE`, `PROJECT_DEACTIVATE`, `CONTRACT_PAUSE`, `CONTRACT_UNPAUSE`, and `VIEW_TRANSACTIONS`. They can be granted only to accounts whose current role is Admin or Reviewer. Demoting an account to User revokes its active blockchain delegations. A revoked permission is denied by the application on the next request.

Governance endpoints (all require the protected root session):
- `GET /api/master-admin/blockchain/governance`
- `POST /api/master-admin/blockchain/delegations` with `{ "userId": 2, "permission": "CREDIT_ISSUE" }`
- `DELETE /api/master-admin/blockchain/delegations/:id`
- `GET /api/master-admin/blockchain/audit?limit=100&offset=0`

The governance audit records grants, revocations and account-role changes. Delegation and audit records are shown in the Master Admin control centre. Audit history is retained during ordinary project-data cleanup.

## On-chain Master Admin authority

The smart contract's initial deployer address is the on-chain Master Admin root. It alone can grant or revoke operational contract roles and use the emergency `pause()` / `unpause()` controls. Generic AccessControl calls cannot create a second root, revoke the current root, or renounce the root role. Root rotation uses a two-step proposal and acceptance process.

The contract emergency pause blocks project registration, verification changes, credit issuance, transfers and retirement. It does not erase or reverse any transaction already confirmed on-chain.

**Important boundary:** The application Master Admin account and the on-chain Master Admin wallet are separate identities until a wallet-signing integration explicitly binds them. The current backend does not hold private keys and does not broadcast blockchain writes. The delegation table currently enforces application-level permissions; it does not automatically grant Solidity roles to wallet addresses. Actual on-chain role administration must be performed by the root wallet until a secure wallet connection, address-ownership proof and transaction reconciliation workflow are implemented and reviewed.

Master Admin supremacy does not make a confirmed public-chain transaction reversible. Revocation blocks future authorized actions; it cannot undo a transaction already broadcast or confirmed.
