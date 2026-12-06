# CarbonChain Blockchain Lifecycle Reconciliation

**Working branch:** `feature/integrated-lifecycle-reconciliation`  
**Baseline:** PR #4 head `03636f547067f8918732cfc27da9fafecda8d45a`  
**Purpose:** Reconcile the project-registration and human-verification lifecycle from PR #1 with the current Master Admin-governed ERC-1155 marketplace and retirement implementation from PR #4.

## 1. Repository decision

Do not merge PR #1 or PR #4 as-is.

- PR #4 is the current operational baseline for marketplace transfers, holder approvals, retirement, Master Admin role delegation/revocation, pause controls, and receipt reconciliation.
- PR #1 contains valuable project registration, evidence-bound human verification, and issuance lifecycle work, but its Solidity contract and server modules use a different contract ABI, role model, and database schema.
- The branches have diverged from the same main-branch merge base. A direct merge or wholesale file copy would introduce incompatible interfaces and duplicate/conflicting migrations.

This work branch is based on the PR #4 head. All reconciliation changes stay isolated here. The `main` branch remains untouched.

## 2. Non-negotiable governance invariants

1. The constructor-selected Master Admin is the sole immutable on-chain root.
2. Only that root may grant or revoke operational contract roles.
3. Admins and Reviewers may exercise only the exact operations delegated by the Master Admin.
4. Application-level delegation and on-chain role assignment are separate controls; both must be active where an operation requires them.
5. Revocation blocks future contract calls immediately. It cannot reverse transactions already confirmed on-chain.
6. Only the Master Admin may pause or unpause the platform contract.
7. No backend private key or seed phrase is stored. Users review and sign transactions in their own wallet.
8. Blockchain activation remains disabled by default. No public deployment, merge to main, or production configuration is authorized by this reconciliation task.

## 3. Required project lifecycle

The unified implementation should enforce this sequence:

1. **Application submission:** project owner creates a project and supplies evidence.
2. **Preliminary screening:** the Python Oracle checks submission completeness. A passing result means only `READY_FOR_HUMAN_REVIEW`; it is not environmental certification.
3. **On-chain registration:** a Master Admin-authorized registrar registers a deterministic project reference and metadata URI. The contract allocates the ERC-1155 token ID and emits `ProjectRegistered`.
4. **Human review:** a delegated Reviewer/Admin examines the project and the latest Oracle assessment. The application constructs a canonical verification snapshot and evidence/assessment digest.
5. **On-chain verification:** a Master Admin-authorized verifier records the digest once. The contract emits `ProjectVerificationRecorded`. The application may mark the project Verified only after the expected event is confirmed.
6. **Issuance authorization:** Master Admin sets the exact issuance cap for the registered token ID.
7. **Credit issuance:** a delegated issuer mints exactly that cap once to the verified project owner's linked wallet. The database is updated only after the expected `CreditsIssued` event is confirmed.
8. **Marketplace and retirement:** retain PR #4's ERC-1155 transfers, explicit holder approvals for delegated operations, and on-chain burn/retirement. Do not represent a token transfer as payment settlement.

## 4. Contract integration required

The PR #4 contract currently has the immutable Master Admin governance model, delegated roles, issuance caps, ERC-1155 transfer controls, retirement and pause. It does not currently have project registration or verification state.

The reconciled contract should add:

- `PROJECT_REGISTRAR_ROLE` and `VERIFIER_ROLE` to the Master Admin-only operational delegation allowlist.
- A project record keyed by a unique `bytes32 projectRef`, containing token ID, registered/verified/active flags, verification hash and metadata URI.
- A monotonically allocated token ID for each unique project reference.
- `registerProject(bytes32,string)`, callable only by a delegated registrar while unpaused.
- `recordProjectVerification(bytes32,bytes32)`, callable only by a delegated verifier while unpaused, requiring a registered active project and a nonzero digest; first verification only.
- Read methods for retrieving a project record and resolving a token ID from a project reference.
- Issuance restricted to a registered, active, verified project token, with the existing Master Admin-set exact cap and one-time mint invariant.
- Tests proving unauthorized registration/verification fail, duplicate registration fails, verification cannot be overwritten, unverified issuance fails, role revocation blocks later calls, and pause blocks lifecycle writes.

Do not copy the PR #1 contract wholesale. Its root handover model conflicts with PR #4's intentionally immutable root, and its issuance/transfer function signatures differ. Any future root recovery or custody model must be decided explicitly before public deployment; it must not silently create an alternate authority.

## 5. Backend and database integration required

Audit the PR #1 lifecycle modules as reference material, then adapt them to PR #4's `ethers` adapter, transaction-intent ledger, wallet schema, and routes. Do not copy their SQL blindly.

Expected project metadata includes:

- deterministic `blockchainProjectRef`
- registration status, transaction hash, chain ID, block number and event log index
- confirmed on-chain token ID and contract address
- verification status, digest, transaction hash, chain ID, block number and event log index
- issuance status and transaction metadata

The backend must:

- prepare exact transaction calldata only after checking project state, authenticated actor, active application delegation, linked wallet, configured chain and contract bytecode;
- check that the wallet has the matching on-chain role;
- verify submitted transaction sender, destination, chain ID and exact calldata against the saved intent;
- wait for the configured confirmation threshold;
- validate the exact expected event, indexed project reference/token ID, actor, recipient, amount and operation reference;
- make reconciliation idempotent and update SQLite only after successful event validation;
- mark reverted transactions as failed without creating Verified status, balances, completed trades or retirement records;
- reject stale, duplicate or already-completed intents;
- keep the Master Admin root checks independent of editable role labels.

The old PR #1 schema contains `blockchain_project_registration_intents`, `blockchain_project_lifecycle_intents`, `wallet_accounts`, `master_admin_guard` and related columns. PR #4 uses a different `blockchain_operations`/wallet schema. A migration design is required before importing any of those modules.

## 6. External event indexing still required

CarbonChain currently reconciles operations initiated through its own UI. It does not automatically index every direct wallet-to-wallet ERC-1155 transfer or holder-initiated burn made outside CarbonChain.

A future indexer must:

- consume `TransferSingle` and `TransferBatch` events, including mint and burn zero-address endpoints;
- persist chain ID, block number, block hash, transaction hash and log index with a uniqueness constraint;
- process logs idempotently and in deterministic order;
- apply a confirmation/finality policy;
- detect reorgs by checking stored block hashes and roll back/replay derived balances safely;
- avoid double-applying events already reconciled through the application operation ledger;
- reconcile indexed on-chain balances against contract `balanceOf` and `totalSupply` reads.

## 7. Known risks to resolve before testnet

- Immutable Master Admin root has no on-chain recovery/rotation path. Decide custody and recovery, preferably with a carefully reviewed multisig model, before any public deployment.
- Review wallet unlink/replacement controls so a root or active operator wallet cannot be detached in a way that leaves governance in an ambiguous state.
- The Python Oracle is a completeness screener, not independent impact verification.
- No INR payment gateway, escrow, settlement, refunds or disputes exist.
- Browser bearer token storage is not production-grade authentication.
- No independent smart-contract security audit has been performed.
- Dependency vulnerabilities and lockfile health need a fresh review.
- Confirmed chain transactions cannot be undone by application role revocation or database edits.

## 8. Validation sequence

1. Compile the reconciled Solidity contract.
2. Run all Hardhat unit tests, including negative authorization and lifecycle cases.
3. Run backend unit tests and frontend production build.
4. Start a local Hardhat node and deploy locally only.
5. Exercise registration, screening, verification, cap setting, issuance, direct transfer, delegated transfer/approval, retirement, pause/unpause and reverted transactions.
6. Confirm that SQLite changes only after matching confirmed receipt events.
7. Test duplicate hashes/intents, stale intents, revoked permissions, wallet mismatch, insufficient balances and failed/reverted transactions.
8. Add and test external event indexing and reorg handling.
9. Review documentation and security boundaries.
10. Only after these checks, discuss a testnet deployment separately. No public deployment or PR merge is part of this work branch's current authorization.

## 9. Current checkpoint

- Created `feature/integrated-lifecycle-reconciliation` from PR #4's verified head.
- Corrected the root README's stale blockchain implementation statements and documented the PR #1/PR #4 incompatibilities.
- Added `PROJECT_REGISTRAR_ROLE` and `VERIFIER_ROLE` under Master Admin-only delegation.
- Added contract project registration, contract-allocated token IDs, one-time human-verification digests, project status controls and verified-project issuance gating.
- Preserved the immutable Master Admin root and allowed the root to perform lifecycle actions directly while delegated operators remain role-gated.
- Extended the backend ABI/role adapter, added deterministic project references and snapshot hashing, added project registration/verification intents, added project schema migrations, and added receipt-event reconciliation.
- Added safe handling for confirmed reverted lifecycle transactions: operation marked FAILED, no project status/balance advancement.
- Added Hardhat lifecycle tests and backend adapter tests, including deterministic project-reference hashing and Master Admin direct lifecycle authority. The React UI now exposes project registration and human-verification transactions and lists the new delegated roles. The Master Admin root wallet is protected against accidental unlink/replacement while chain-linked records or blockchain mode are active, and wallets with pending operations cannot be unlinked.
- CI runs #327, #328 and #329 passed all three jobs. Latest run #329 verified backend syntax/tests, frontend production build, Python Oracle tests, Solidity compilation and the expanded governance/project-lifecycle Hardhat suite.
- No merge, deployment, RPC configuration, secret use, or changes to `main` were made.
- Next engineering task: complete local-chain end-to-end testing of the frontend, backend, MetaMask and local EVM together, then build the external ERC-1155 event indexer with idempotency, confirmation/finality and reorg-safe reconciliation.
