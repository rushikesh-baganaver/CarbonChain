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

The deployer receives only the initial `DEFAULT_ADMIN_ROLE`. Grant registrar, verifier and issuer roles to separate approved addresses during setup. Do not use a personal wallet as a long-term production issuer.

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
| `DEFAULT_ADMIN_ROLE` | Grants and revokes the other roles |
| `PROJECT_REGISTRAR_ROLE` | Registers project references and metadata URIs |
| `VERIFIER_ROLE` | Records verification hashes and can deactivate/reactivate verified projects |
| `ISSUER_ROLE` | Issues credits for active, verified projects |

Use separate operational wallets for registrar, verifier and issuer roles where possible. For a serious deployment, place administrative authority behind a multisig and obtain an independent smart-contract security review.

## Initial design choices

- ERC-1155 represents project-specific credit types through distinct token IDs.
- The project reference is a bytes32 value, intended to be a hash or stable opaque reference to an off-chain project record.
- Metadata and verification evidence should be stored off-chain. Store content-addressed references or hashes on-chain, not private documents or personal information.
- One token unit represents one project-defined credit unit. The application must enforce a consistent relationship to tCO2e and disclose the applicable methodology.
- Marketplace settlement, fiat payments, bridge support, fractional credits and registry interoperability are not implemented in this first contract.
