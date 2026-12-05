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

Only reviewer, admin, and master_admin roles can access this endpoint. Transaction creation and state transitions are internal module operations for now. No API route broadcasts transactions, and no private key or signer is configured.

Transaction records are treated as audit history and are not removed by the existing project-data cleanup presets. They remain visible in the Master Admin database overview. This provides a local record of transaction lifecycle, not proof that an environmental claim is true.
