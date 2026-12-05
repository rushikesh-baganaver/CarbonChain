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
