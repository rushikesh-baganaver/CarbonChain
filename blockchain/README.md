# CarbonChain Blockchain Layer

This folder contains the first blockchain implementation for CarbonChain.

## Current scope

The first contract uses **ERC-1155** so each environmental project can have its own credit token ID while sharing one contract.

- A registrar records a project reference and metadata URI.
- A verifier records a verification hash.
- An issuer can mint credits only after verification.
- Holders can transfer credits using standard ERC-1155 transfers.
- Holders can retire their own credits. Retirement burns the units and emits a permanent on-chain event.
- Issuance and retirement references cannot be reused.

The contract does not measure carbon reductions, inspect evidence, certify projects, or independently validate the verification hash. Those decisions remain in the off-chain Proof-of-Impact and human-review workflow. The contract enforces role permissions and records the references and token movements.

## Requirements

- Node.js 20 recommended
- npm

## Install and test locally

From the repository root:

```powershell
cd blockchain
npm install
npm test
npm run compile
npm run demo
```

Run a local JSON-RPC development node in a separate terminal:

```powershell
cd blockchain
npm run node
```

Deploy to the local node from another terminal:

```powershell
cd blockchain
npm run deploy:local
```

The deployer receives the single initial `DEFAULT_ADMIN_ROLE`, which is the on-chain Master Admin root (`MASTER_ADMIN_ROLE`). It alone can grant and revoke registrar, verifier and issuer roles, and it controls emergency pause/unpause. The root role cannot be granted, revoked or renounced through generic AccessControl methods. Root rotation requires a two-step proposal and acceptance by the new root address. Do not use a personal wallet as a long-term production issuer.

## Sepolia configuration (not deployed by default)

Copy `.env.example` to `.env`, then set:

- `SEPOLIA_RPC_URL`
- `DEPLOYER_PRIVATE_KEY`

Keep `.env` private. Never commit real keys.

After configuration:

```powershell
npm run deploy:sepolia
```

A deployment to Sepolia is a separate, deliberate action. This project setup does not deploy automatically.

## Contract roles

| Role | Responsibility |
|---|---|
| `MASTER_ADMIN_ROLE` / `DEFAULT_ADMIN_ROLE` | Single root authority; grants/revokes operational roles, controls emergency pause, and initiates two-step root rotation |
| `PROJECT_REGISTRAR_ROLE` | Registers project references and metadata URIs |
| `VERIFIER_ROLE` | Records verification hashes and can deactivate/reactivate verified projects |
| `ISSUER_ROLE` | Issues credits for active, verified projects |

Use separate operational wallets for registrar, verifier and issuer roles where possible. The root wallet should be secured with a hardware wallet or audited multisig before any public deployment. The contract is a student-project foundation and must receive an independent smart-contract security review before production use.

## Initial design choices

- ERC-1155 represents project-specific credit types through distinct token IDs.
- The project reference is a bytes32 value, intended to be a hash or stable opaque reference to an off-chain project record.
- Metadata and verification evidence should be stored off-chain. Store content-addressed references or hashes on-chain, not private documents or personal information.
- One token unit represents one project-defined credit unit. The application must enforce a consistent relationship to tCO2e and disclose the applicable methodology.
- Marketplace settlement, fiat payments, bridge support, fractional credits and registry interoperability are not implemented in this first contract.

## Master Admin emergency controls

The on-chain Master Admin can call:
- `pause()` to stop project registration, verification changes, credit issuance, transfers and retirement.
- `unpause()` to resume those operations.
- `grantRole(role, account)` and `revokeRole(role, account)` for operational roles only.
- `proposeMasterAdmin(address)` followed by `acceptMasterAdmin()` from the proposed address to rotate the single root authority.

No generic AccessControl call can create a second Master Admin or remove the current root. The application-side Master Admin account is not automatically connected to this wallet. The current Express backend is read-only for chain connectivity and does not broadcast transactions or store signing keys.
