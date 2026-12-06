# CarbonChain Blockchain Module

The blockchain module provides ERC-1155 carbon-credit tokens and a Master Admin-governed project lifecycle. The current implementation is on the isolated `feature/integrated-lifecycle-reconciliation` branch. It has not been merged into `main` or deployed to a public network.

## Implemented contract workflow

1. A Master Admin or delegated registrar registers a deterministic project reference and metadata URI.
2. The contract allocates a unique ERC-1155 token ID and emits `ProjectRegistered`.
3. A Master Admin or delegated verifier records a one-time verification digest for the project.
4. The backend only marks the project Verified after it confirms the exact `ProjectVerificationRecorded` event.
5. The Master Admin sets the exact issuance cap for the registered, active and verified project token.
6. A Master Admin or delegated issuer mints exactly that approved quantity once.
7. Holders transfer ERC-1155 credits directly, or approve a delegated marketplace operator.
8. Holders retire credits by burning them. A delegated retirement operator requires both Master Admin delegation and holder approval.

The contract includes project active/inactive state, replay-resistant retirement references, pause/unpause, supply tracking, and whole-credit token quantities.

## Governance model

The constructor-selected address is stored as immutable `masterAdmin` and is the sole holder of `DEFAULT_ADMIN_ROLE` and `MASTER_ADMIN_ROLE`.

Only this root can grant or revoke operational roles, set issuance caps, or pause/unpause the platform. The root can perform project registration, verification, and issuance directly; other operators must hold the corresponding delegated role.

| Role | Responsibility |
|---|---|
| `ADMIN_ROLE` | Delegated platform operations |
| `REVIEWER_ROLE` | Review-related operations |
| `PROJECT_REGISTRAR_ROLE` | Register project references |
| `VERIFIER_ROLE` | Record human-review digests and change project active status |
| `ISSUER_ROLE` | Mint the exact Master Admin-approved credit quantity |
| `MARKET_OPERATOR_ROLE` | Transfer on behalf of a holder after ERC-1155 approval |
| `RETIREMENT_OPERATOR_ROLE` | Burn on behalf of a holder after ERC-1155 approval |

Revocation takes effect for subsequent contract calls. It cannot reverse a transaction that has already been confirmed. Admins and Reviewers cannot grant themselves roles or alter the root authority.

**Root custody warning:** the current Master Admin address is immutable and has no recovery or rotation path. Choose and review the root custody model before any public deployment. No production key or seed phrase belongs in the backend or repository.

## Backend and frontend integration

The Express backend validates chain ID, contract bytecode and Master Admin identity. It prepares project registration, verification, issuance-cap, issuance, transfer, approval, retirement and governance transaction intents. The user signs writes in MetaMask; the backend never stores wallet private keys.

Project registration and human verification are reconciled from their exact contract events. SQLite project status and token mappings advance only after a successful receipt meets the configured confirmation threshold. Confirmed reverted lifecycle transactions are marked failed without advancing project status or credit balances. Project evidence is frozen while verification is pending and after its on-chain verification is confirmed.

The React UI exposes project registration and human-verification actions, pending wallet operations, Master Admin role delegation, holder approvals, marketplace transfers and retirement.

## Important boundaries and remaining work

- Blockchain activation remains disabled by default. No RPC endpoint, chain, contract address, public testnet or mainnet deployment is configured.
- The current backend reconciles CarbonChain-initiated transactions. Direct external wallet transfers and self-burns are not yet automatically indexed into SQLite.
- An idempotent external event indexer with confirmation/finality and reorg handling is still required.
- Marketplace transfers move token ownership only. There is no INR payment gateway, escrow, settlement, refunds or dispute handling.
- The Python Oracle checks submission completeness. It does not independently verify environmental impact or certify carbon credits.
- The contract and backend have not received an independent security audit.
- Browser bearer-token storage is not production-grade authentication.
- Dependency vulnerabilities and operational recovery procedures still require review.

## Local development

Requires Node.js 22 or newer and npm.

```bash
cd blockchain
npm install
npm run compile
npm test
```

Run a local Hardhat node in one terminal:

```bash
npm run node
```

Deploy to that local node in another terminal:

```bash
npm run deploy:local
```

Local deployment and local-chain testing are development activities only. Keep `BLOCKCHAIN_ENABLED=false` in the application until a deliberately selected network, deployed contract, chain ID, Master Admin address and security controls have been checked.

Never commit `.env`, RPC provider secrets, private keys or seed phrases. Public testnet deployment requires a separate explicit decision after local end-to-end QA.
