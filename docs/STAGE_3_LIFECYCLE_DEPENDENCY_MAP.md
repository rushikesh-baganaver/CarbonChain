# Stage 3 Lifecycle and Dependency Map

## Purpose

This is a source-derived map of current operation lifecycles and journal capture. Journal rows record application-side operation metadata and selected project effects; they are not a general-purpose restore engine and do not make external chain state safe to reverse.

## Shared lifecycle

| Phase | Current behavior | Journal status |
|---|---|---|
| Intent | Inserts a `blockchain_operations` row and may also update business rows or create notifications. | Project registration and verification business fields are captured; operation metadata is captured for issuance cap, role update, platform control and approval. |
| Submission | Validates sender, contract destination and prepared calldata, then sets operation `SUBMITTED`, transaction hash and chain ID. | Captured for project registration, verification, issuance cap, role update, platform control and approval. |
| Successful confirmation | Verifies receipt, transaction sender/destination/hash and operation-specific event, then reconciles database effects in a SQLite transaction. | Captured only for project registration. |
| Reverted receipt | Sets operation `FAILED`; some operation types also update project/request state. | Captured only for project registration. |
| Reorg | Stage 2 fail-closed quarantine/manual review applies to app-managed operation effects. | No general automatic restore/replay. |

## Operation-specific effect map

| Operation type | Intent-time database effects | Successful confirmation effects | Reverted receipt effects | Dependency group / recovery concern |
|---|---|---|---|---|
| `PROJECT_REGISTRATION` | Insert operation; update `projects.blockchainProjectRef`, registration status, chain ID and contract address. | Update project registration status, tx/block/log coordinates, token ID, chain ID and contract; update operation confirmation metadata. | Mark operation failed and pending project registration as failed. | `PROJECT:<projectId>`; current implemented journal coverage. |
| `PROJECT_VERIFICATION` | Insert operation; set project verification status to pending and store verification hash. | Set project status to Verified and write verification hash/tx/block/log/chain/contract; confirm operation. | Set project verification status to failed; mark operation failed. | `PROJECT:<projectId>`; must preserve project registration and Oracle assessment prerequisites. |
| `ROLE_UPDATE` | Insert operation with target wallet, role and enabled flag. Master Admin-only intent route. | Confirm operation after matching `OperationalRoleUpdated` event. | Operation marked failed. | `ROLE:<targetAddress>:<role>`; operation lifecycle journaled; never restore authority by bypassing Master Admin or undo a later role change. |
| `PLATFORM_CONTROL` | Insert operation with pause/unpause action. Master Admin-only intent route. | Confirm operation after matching `PlatformPauseChanged` event. | Operation marked failed. | `PLATFORM_CONTROL`; operation lifecycle journaled; pause state is global and later control operations may supersede earlier ones. |
| `ISSUANCE_CAP` | Insert operation with project, token ID and exact cap. Master Admin-only intent route. | Confirm operation after matching `ProjectIssuanceCapSet` event. | Operation marked failed. | `PROJECT:<projectId>`; cap is an on-chain prerequisite for issuance and can be changed later by Master Admin. |
| `ISSUANCE` | Insert operation with project, seller, token ID, amount and price. | Insert `carbon_credits`; insert `credit_price_history`; insert seller `portfolio` row; update project status/tokenized credits; confirm operation. | Operation marked failed. | `PROJECT:<projectId>`, `TOKEN:<tokenId>`, `PORTFOLIO:<sellerId>:<tokenId>`; multiple inserts and project transition must be reversed as one dependency-aware unit. |
| `MARKET_TRANSFER` (holder-signed) | Insert operation; insert seller notification requesting signature. | Decrease seller portfolio; delete empty seller portfolio row; increase or insert buyer portfolio; decrement `carbon_credits.availableCredits`; insert SELL and BUY trade rows; confirm operation. | Operation marked failed. | `TOKEN:<tokenId>`, `PORTFOLIO:<sellerId>:<tokenId>`, `PORTFOLIO:<buyerId>:<tokenId>`, `TRADE:<txHash>`; a reorg must not overwrite subsequent transfers or balances. |
| `MARKET_TRANSFER` (delegated) | Insert operation; no notification in this route. | Same transfer reconciliation as holder-signed transfer. | Operation marked failed. | Same transfer dependencies; additionally depends on seller approval and Master Admin-delegated market-operator role. |
| `APPROVAL` | Insert operation with holder, operator and approval boolean. | Confirm operation after matching `ApprovalForAll` event. | Operation marked failed. | `APPROVAL:<holder>:<operator>`; operation lifecycle journaled; holder controls approval, separate from Master Admin role delegation. |
| `RETIREMENT` (holder-signed) | Insert operation; update retirement request human and on-chain references. | Decrease/delete holder portfolio; insert `retirements` row; increment project retired credits and possibly set project status Retired; mark retirement request Completed/CONFIRMED with tx metadata; confirm operation. | Operation marked failed. | `RETIREMENT_REQUEST:<requestId>`, `PROJECT:<projectId>`, `PORTFOLIO:<holderId>:<tokenId>`; must coordinate token burn, request, retirement record and project totals. |
| `RETIREMENT` (delegated) | Same reference updates, via operator route; insert operation. | Same retirement reconciliation. | Operation marked failed. | Same retirement dependencies; additionally depends on holder approval and Master Admin-delegated retirement-operator role. |

## Cross-cutting rules before implementation

1. Capture each business-row effect and the operation status transition in the same SQLite transaction.
2. Include every inserted, updated and deleted row. For deletes, record the complete allowlisted before-image needed for a safe restore.
3. Use deterministic row keys and dependency groups. Do not infer dependencies from operation type alone.
4. Validate before-images at recovery time. If current values differ from the journal's expected after-image, quarantine instead of overwriting later legitimate changes.
5. Treat notifications as side effects that may already have been delivered; do not blindly delete or replay them during reorg recovery.
6. Keep external chain state authoritative for transaction outcome, while the local journal records exactly what the application changed.
7. Do not automatically reverse role changes, platform pause state, approvals, transfers, issuance or retirements until later-operation dependencies and chain canonicality are proven.
8. Keep blockchain disabled; no deployment, merge or activation is authorized by this mapping.

## Recommended implementation order

1. Add route-level tests for `ROLE_UPDATE`, `PLATFORM_CONTROL`, and `APPROVAL`, including rollback and event-mismatch cases.
2. `ISSUANCE`: multiple inserts and project/token/portfolio dependencies.
5. `MARKET_TRANSFER`: concurrent balance and listing changes; require compare-before-restore and later-transfer conflict tests first.
6. `RETIREMENT`: portfolio, retirement ledger, request and project aggregate effects; implement only after transfer recovery primitives are proven.

## Verification boundary

GitHub Actions run #376 for commit `8f1e6aeef34e6f026ab66f5a1fe8b12fef6c7f10` passed all three jobs. The subsequent documentation-only commit records that result. This source map is a design artifact, not test evidence. The existing Windows SQLite database has not been migrated in this environment; validate only against a separately copied database file, never the original.
