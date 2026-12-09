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

**Important boundary:** The application Master Admin account and the on-chain Master Admin wallet are separate identities until a wallet-signing integration explicitly binds them. The backend now supports proof-of-ownership wallet linking through a short-lived, single-use `personal_sign` challenge. It verifies the signature through the EVM `ecrecover` precompile on the configured RPC and checks the chain ID. The application Master Admin account can establish one protected root wallet. Standard unlinking and changing the root wallet are blocked. This links the identities for audit and account association only: the backend still does not hold private keys, broadcast blockchain writes, or automatically synchronize application delegations into Solidity roles.

Master Admin supremacy does not make a confirmed public-chain transaction reversible. Revocation blocks future authorized actions; it cannot undo a transaction already broadcast or confirmed.

## MetaMask wallet ownership linking

The Wallet page allows a signed-in user to connect MetaMask and prove control of one EVM address. The browser requests a challenge from the authenticated backend, asks MetaMask to sign the exact message using `personal_sign`, then submits the signature for verification.

The server:
- Generates a cryptographically random nonce and a five-minute challenge bound to the authenticated user, application origin and chain ID.
- Stores the exact challenge server-side; the browser cannot substitute a different message.
- Requires the configured `BLOCKCHAIN_RPC_URL` and checks its chain ID against the signed challenge.
- Uses the RPC's `web3_sha3` method to calculate the EIP-191 personal-sign digest and calls the EVM `ecrecover` precompile using `eth_call` to recover the signing address.
- Rejects malformed, high-s and unsupported signatures, expired challenges, replayed challenges and wallets already linked to another account.
- Stores one linked wallet per CarbonChain user and records link/unlink events in `wallet_governance_audit`.

The Master Admin root wallet is protected by `master_admin_wallet_guard`. Once established, it cannot be unlinked or replaced through the ordinary Wallet page. Root wallet rotation must be handled as a separately audited two-step handoff. Ordinary database cleanup does not include the root wallet guard or wallet audit history.

### Wallet API

- `GET /api/wallet`: read the signed-in account's wallet-link status.
- `POST /api/wallet/challenge` with `{ "chainId": 31337 }`: create a one-time challenge.
- `POST /api/wallet/verify` with `{ "challengeId": "...", "signature": "0x..." }`: verify and link the recovered address.
- `DELETE /api/wallet`: unlink a non-root account's wallet.

### Configuration

Set these in `server/.env`:
- `BLOCKCHAIN_RPC_URL`: HTTP(S) RPC endpoint for the intended EVM network.
- `BLOCKCHAIN_CHAIN_ID`: expected chain ID (recommended; the wallet challenge enforces it when set).
- `APP_ORIGIN`: exact browser origin allowed to request wallet-link challenges, e.g. `http://localhost:5173`.

The RPC provider must support standard `eth_chainId`, `web3_sha3`, and `eth_call` requests, including the EVM ecrecover precompile at address `0x0000000000000000000000000000000000000001`. No wallet private key is sent to the server. The signature proves ownership of the address for this challenge only; it is not a transaction signature and does not authorize contract writes.

**Operational note:** wallet linking requires an RPC URL even when general blockchain status monitoring is disabled. For local development, run a Hardhat node and set the RPC URL to `http://127.0.0.1:8545` and chain ID to `31337`. The connected MetaMask account must use that same local network. Never point the Master Admin root wallet at a public network until contract review and the deployment plan are complete.


## Application-to-contract role synchronization preparation

The protected Master Admin root can request a validated transaction payload for an explicit Solidity role grant or revocation:

`POST /api/master-admin/blockchain/role-sync/prepare`

Example body:

```json
{ "targetUserId": 12, "permission": "PROJECT_VERIFY", "action": "GRANT" }
```

This endpoint is deliberately a **preparation-only** step. It verifies the persisted application root, the linked root wallet, the target account's linked wallet, the matching application delegation state, configured RPC chain, deployed contract bytecode, and the root wallet's on-chain `DEFAULT_ADMIN_ROLE`. It then returns the contract address and ABI-encoded `grantRole(bytes32,address)` or `revokeRole(bytes32,address)` call data for a future MetaMask client-side signing step. It never broadcasts a transaction.

Current role mapping:
- `PROJECT_REGISTER` → `PROJECT_REGISTRAR_ROLE`
- `PROJECT_VERIFY` and `PROJECT_DEACTIVATE` → shared `VERIFIER_ROLE`. Because the contract role permits both verification and deactivation, the preparation endpoint requires both application delegations to be active before granting it and both to be revoked before removing it.
- `CREDIT_ISSUE` → `ISSUER_ROLE`
- `CREDIT_TRANSFER` and `CREDIT_RETIRE` are holder actions, not assignable Solidity roles.
- `CONTRACT_PAUSE` and `CONTRACT_UNPAUSE` remain reserved for the on-chain root and cannot be delegated.

A grant requires an active application delegation. A revocation requires the application delegation to have been revoked first. The Master Admin must review and sign the returned call in MetaMask in the next integration step. Until that client-side submission and transaction-ledger recording workflow is completed, this endpoint does not synchronize roles on-chain and must not be described as doing so.

Additional server configuration:
- `BLOCKCHAIN_CONTRACT_ADDRESS`: deployed CarbonCreditToken address on the configured chain.

## On-demand transaction receipt reconciliation

The Master Admin control centre can ask the backend to reconcile locally recorded `SUBMITTED` transactions with the configured chain's receipts. The endpoint is:

`POST /api/master-admin/blockchain/reconcile`

It is read-only with respect to the blockchain. It does not send, replace or cancel a transaction. For each submitted record, the reconciler checks the configured chain ID, queries `eth_getTransactionReceipt`, validates the returned transaction hash and receipt fields, and compares the mined block with the latest block.

- No receipt: transaction remains `SUBMITTED`.
- Successful receipt with fewer than the required confirmations: transaction remains `SUBMITTED`.
- Successful receipt with enough confirmations: transaction becomes `CONFIRMED`.
- Mined receipt with status `0x0`: transaction becomes `FAILED` and records the block, gas used and failure status.
- Chain mismatch or malformed RPC data: reconciliation stops with an error rather than changing the affected record.

Configure `BLOCKCHAIN_CONFIRMATIONS` in `server/.env` (default is 1; use a larger value for a public test network). The Master Admin root is the only account allowed to run reconciliation. A reconciliation pass checks at most 100 submitted records. This is a receipt-status foundation; a production indexer will also need reorg handling, finality policy, retry scheduling and event-to-project reconciliation.
## On-chain project registration (first application workflow)
- An Admin/Reviewer with an active PROJECT_REGISTER application delegation can prepare registration for a project that is still Pending Verification. The protected application Master Admin root is also eligible, but the linked wallet must hold the on-chain PROJECT_REGISTRAR_ROLE.
- The wallet must be linked to the signed-in CarbonChain account and use the configured chain. The backend checks deployed contract bytecode and the on-chain registrar role before returning calldata.
- The browser sends the prepared call through MetaMask. The backend accepts the transaction hash only after checking the exact sender, destination contract, chain ID and calldata against the prepared intent.
- The submitted transaction is recorded in the transaction ledger and the project stores its reference and transaction hash. The read-only status endpoint calls getProject(bytes32) to confirm registration and record its token ID.
- The metadata URI is currently a stable application reference (carbonchain://projects/<id>), not an externally hosted evidence package. The contract stores a reference hash and URI; it does not validate evidence or environmental impact.
- Project verification and credit issuance are now also wired to MetaMask and the Solidity contract. Marketplace transfers and retirement remain simulated application workflows.

## On-chain human verification and credit issuance
- Human verification is available only after the project registration is confirmed on-chain and the latest Python evidence-screening record is READY_FOR_HUMAN_REVIEW. The Oracle result is only a completeness screen; a human reviewer still makes the approval decision.
- The reviewer must have an active PROJECT_VERIFY application delegation and a linked wallet holding VERIFIER_ROLE. The role synchronizer requires both PROJECT_VERIFY and PROJECT_DEACTIVATE delegations before granting the shared Solidity VERIFIER_ROLE, because that contract role can perform both actions.
- The backend creates a verification digest from the project reference, assessment ID and assessment response, reviewer account and review time. MetaMask signs the contract call. The application does not mark the project Verified until the Master Admin reconciliation validates a confirmed ProjectVerificationRecorded event against the expected project reference, digest and reviewer wallet.
- Credit issuance is available only after on-chain verification has been confirmed in the application. The issuer needs an active CREDIT_ISSUE delegation and an on-chain ISSUER_ROLE. The project owner must also have a linked wallet on the configured chain; issued ERC-1155 units are minted to that owner wallet.
- The current ERC-1155 contract issues whole-number units only. Fractional quantities are rejected rather than silently rounded. The on-chain issuance reference is unique and replay-protected by the contract.
- The application does not mark credits as Issued or update issuedCredits until reconciliation validates a confirmed CreditsIssued event, including project reference, token ID, recipient, amount and issuance reference. A successful receipt without the expected contract event is left submitted for investigation.
- Legacy database-only PUT /api/projects/:id/verify and PUT /api/projects/:id/issue endpoints return HTTP 410. They cannot bypass the on-chain lifecycle.
- The Master Admin runs the existing transaction reconciliation action after transactions are mined. Reconciliation checks the configured chain and confirmation threshold, validates contract events, and only then advances the application state. Transactions that are pending, under-confirmed or reverted do not advance project status.
- The later Tokenize Credits / marketplace listing, trades, portfolio balances and retirement flows still use the prototype SQLite marketplace ledger. They are not yet ERC-1155 transfers or on-chain burns. Do not describe those flows as on-chain token movements.
- The contract records project references and authorized state changes; it does not independently validate evidence, measure emissions or certify environmental impact. Independent verification and production-grade legal, security and oracle review remain necessary.
- Project deletion/cancellation is blocked while a relevant blockchain transaction is pending and is blocked after a project has a confirmed on-chain registration, verification or issuance. This prevents the SQLite-only cancellation path from silently diverging from an active on-chain record. An on-chain deactivation and holder-reconciliation workflow is a required future milestone.

## Explicit write enablement
- Keep BLOCKCHAIN_ENABLED=false until a contract is deployed to the intended network, its address and chain ID have been checked, and the Master Admin wallet/operational roles are configured.
- Set BLOCKCHAIN_ENABLED=true to enable MetaMask transaction preparation and submission recording for role synchronization, project registration, human verification and credit issuance. Every transaction still requires the user to review and sign it in MetaMask; the backend never holds a signing key.
- The connection panel reports writesEnabled only when the integration flag is true, the configured chain matches, and deployed contract bytecode is detected. Read-only receipt reconciliation remains available to reconcile transactions already submitted if writes are later disabled.
