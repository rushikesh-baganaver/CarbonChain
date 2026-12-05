# CarbonChain Blockchain Module

This module introduces the first real on-chain component: an ERC-1155 carbon-credit contract with strict Master Admin governance.

## Implemented in this milestone

- ERC-1155 project-batch token IDs and per-ID supply tracking.
- Issuance restricted to the delegated `ISSUER_ROLE`.
- Standard ERC-1155 wallet-to-wallet transfers.
- Holder-initiated retirement by burning credits.
- Delegated marketplace transfers and delegated retirement, both requiring explicit holder operator approval.
- Single immutable Master Admin root.
- Master Admin-only delegation and immediate revocation of operational roles.
- Master Admin emergency pause/unpause for issuance, transfers, and retirement.
- Unique retirement references to prevent replayed retirement records.
- Automated Hardhat tests for governance, issuance, transfers, burns, approvals, and pause controls.

## Governance model

The deploying Master Admin address is permanently stored as `masterAdmin` and is the only holder of `DEFAULT_ADMIN_ROLE` and `MASTER_ADMIN_ROLE`. The contract intentionally does not expose inherited role-granting paths. Admins and Reviewers cannot grant, revoke, or escalate roles.

The Master Admin may delegate these operational roles:

| Role | Intended responsibility |
|---|---|
| `ADMIN_ROLE` | Platform operational administration |
| `REVIEWER_ROLE` | Review/verification workflow |
| `ISSUER_ROLE` | Mint approved project credits |
| `MARKET_OPERATOR_ROLE` | Transfer credits for a holder after explicit ERC-1155 operator approval |
| `RETIREMENT_OPERATOR_ROLE` | Burn on behalf of holders who explicitly approve the operator |

Revocation is effective immediately for subsequent transactions. It cannot reverse transactions already confirmed on-chain.

## Important design boundaries

- Transfers are actual ERC-1155 transfers. This contract does not yet implement paid marketplace escrow or settlement.
- Retirement is an on-chain burn. A wallet can retire its own credits. A delegated retirement operator needs explicit ERC-1155 operator approval from the holder.
- The Express/SQLite backend has a read-only RPC adapter, wallet verification, transaction-intent routes and event-based reconciliation for CarbonChain-initiated operations. The React UI can connect an injected EVM wallet, delegate roles and submit pending operations. Direct transfers or self-burns performed outside CarbonChain are not yet automatically indexed into SQLite.
- No contract has been deployed. No RPC, private key, wallet, or chain is configured.
- The contract does not certify environmental impact or establish that credits meet an external carbon standard.
- ERC-1155 token IDs must be mapped to CarbonChain project records by the backend integration. The current prototype uses whole credit units.

## Setup

Requires Node.js 18.17+ and npm.

```bash
cd blockchain
npm install
npm test
npm run compile
```

Run a local development chain in one terminal:

```bash
npm run node
```

Then, in another terminal:

```bash
npm run deploy:local
```

## Deployment safety

Copy `.env.example` to `.env` only when preparing a testnet deployment. Never commit a private key. Do not set application blockchain activation flags or send transactions until the contract, chain ID, RPC, wallet ownership, and Master Admin address have been independently checked.

## Next integration work

1. Add a backend chain adapter with chain-ID and contract-address validation.
2. Persist transaction intents and transaction hashes separately from simulated trade rows.
3. Reconcile ERC-1155 transfer/burn events before marking marketplace trades or retirements complete.
4. Add an explicit purchase escrow/payment design before claiming paid on-chain marketplace settlement.
5. Run the backend and frontend test suites, then complete a full local-chain integration test.
