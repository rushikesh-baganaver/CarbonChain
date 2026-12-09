# Stage 3 Lifecycle and Dependency Map

## Purpose

This is a source-derived map of current operation lifecycles and journal capture. Journal rows now capture the full local write sets for project registration, verification, issuance, marketplace transfer and retirement, plus operation lifecycle metadata for governance operations. They are not a general-purpose restore engine and do not make external chain state safe to reverse.

## Shared lifecycle

| Phase | Current behavior | Journal status |
|---|---|---|
| Intent | Inserts an operation and may update project/request rows or create a seller notification. | Business effects captured for registration, verification and retirement; operation insert captured for issuance, governance, transfer and retirement; seller notification captured for holder-signed transfer. |
| Submission | Validates sender, contract destination and prepared calldata, then sets operation `SUBMITTED`, transaction hash and chain ID. | Captured for registration, verification, issuance cap, role update, platform control, approval, issuance, transfer and retirement. |
| Successful confirmation | Verifies receipt, sender/destination/hash and exact operation event, then reconciles effects in a SQLite transaction. | Full local write sets captured for registration, verification, issuance, transfer and retirement. Governance operations capture operation confirmation metadata only. |
| Reverted receipt | Sets operation `FAILED`; registration/verification may also update project lifecycle state. | Operation failure metadata captured for all journal-enabled types; project failure state captured for registration and verification. No transfer/retirement business ledger changes are applied on revert. |
| Reorg | Stage 2 fail-closed quarantine/manual review applies to app-managed operation effects. | No general automatic restore/replay. |

## Operation-specific effect map

| Operation type | Intent-time database effects | Successful confirmation effects | Reverted receipt effects | Dependency group / recovery concern |
|---|---|---|---|---|
| `PROJECT_REGISTRATION` | Insert operation; update `projects.blockchainProjectRef`, registration status, chain ID and contract address. | Update project registration status, tx/block/log coordinates, token ID, chain ID and contract; update operation confirmation metadata. | Mark operation failed and pending project registration as failed. | `PROJECT:<projectId>`; shared with verification, issuance, issuance-cap and retirement effects so dependent canonical work blocks unsafe reversal. |
| `PROJECT_VERIFICATION` | Insert operation; set project verification status to pending and store verification hash. | Set project status to Verified and write verification hash/tx/block/log/chain/contract; confirm operation. | Set project verification status to failed; mark operation failed. | `PROJECT:<projectId>`; shared with registration, issuance, issuance-cap and retirement effects; preserve registration and Oracle assessment prerequisites. |
| `ROLE_UPDATE` | Insert operation with target wallet, role and enabled flag. Master Admin-only intent route. | Confirm operation after matching `OperationalRoleUpdated` event. | Operation marked failed. | `ROLE:<targetAddress>:<role>`; shared across later changes to the same role; never restore authority by bypassing Master Admin or undo a later role change. |
| `PLATFORM_CONTROL` | Insert operation with pause/unpause action. Master Admin-only intent route. | Confirm operation after matching `PlatformPauseChanged` event. | Operation marked failed. | `PLATFORM_CONTROL`; shared across pause/unpause operations because state is global and later control operations may supersede earlier ones. |
| `ISSUANCE_CAP` | Insert operation with project, token ID and exact cap. Master Admin-only intent route. | Confirm operation after matching `ProjectIssuanceCapSet` event. | Operation marked failed. | `PROJECT:<projectId>`; shared with issuance and project lifecycle operations; cap is an on-chain prerequisite and can be changed later by Master Admin. |
| `ISSUANCE` | Insert operation with project, seller, token ID, amount and price. | Insert `carbon_credits`; insert `credit_price_history`; insert seller `portfolio` row; update project status/tokenized credits; confirm operation. | Operation marked failed. | `PROJECT:<projectId>`, `TOKEN:<tokenId>`, `PORTFOLIO:<sellerId>:<tokenId>`, `PRICE:<tokenId>`; shared with later transfers, retirements and project lifecycle operations. |
| `MARKET_TRANSFER` (holder-signed) | Insert operation and seller notification requesting signature; both inserts are journaled atomically. | Decrease seller portfolio and journal the update plus possible delete; increase or insert buyer portfolio; decrement `carbon_credits.availableCredits`; insert SELL and BUY trade rows; confirm operation and receipt coordinates. All local effects are journaled in the confirmation transaction. | Operation failure is journaled; no portfolio, inventory or trade effects are applied. | `TOKEN:<tokenId>`, `PORTFOLIO:<sellerId>:<tokenId>`, `PORTFOLIO:<buyerId>:<tokenId>`, `TRADE:<txHash>`, `TRANSFER:<operationId>`; shared groups detect later dependent transfers, issuances and retirements. |
| `MARKET_TRANSFER` (delegated) | Insert operation; intent is journaled atomically; no notification in this route. | Same fully journaled transfer reconciliation as holder-signed transfer. | Operation failure is journaled. | Same transfer dependencies plus `ROLE:<operator>:MARKET_OPERATOR_ROLE` and `APPROVAL:<seller>:<operator>`; later canonical transfers/permission changes block unsafe reversal. |
| `APPROVAL` | Insert operation with holder, operator and approval boolean. | Confirm operation after matching `ApprovalForAll` event. | Operation marked failed. | `APPROVAL:<holder>:<operator>`; shared across later approve/revoke actions for the same pair; holder controls approval, separate from Master Admin role delegation. |
| `RETIREMENT` (holder-signed) | Insert operation and update retirement request human/on-chain references; both effects are journaled atomically. | Decrease holder portfolio and journal the update plus possible delete; insert `retirements` row; increment project retired credits and possibly set project status Retired; mark retirement request Completed/CONFIRMED; confirm operation and receipt coordinates. All local effects are journaled in the confirmation transaction. | Operation failure is journaled; retirement ledger, portfolio and project totals are not changed. | `RETIREMENT_REQUEST:<requestId>`, `PROJECT:<projectId>`, `PORTFOLIO:<holderId>:<tokenId>`; shared groups detect later project, transfer and retirement dependencies. |
| `RETIREMENT` (delegated) | Same journaled request-reference update and operation insert via operator route. | Same fully journaled retirement reconciliation. | Operation failure is journaled. | Same retirement dependencies plus `ROLE:<operator>:RETIREMENT_OPERATOR_ROLE` and `APPROVAL:<holder>:<operator>`; later canonical retirements/permission changes block unsafe reversal. |

## Cross-cutting rules before implementation

1. Capture each business-row effect and the operation status transition in the same SQLite transaction.
2. Include every inserted, updated and deleted row. For deletes, record the complete allowlisted before-image needed for a safe restore.
3. Use deterministic row keys and dependency groups. Do not infer dependencies from operation type alone.
4. Validate before-images at recovery time. If current values differ from the journal's expected after-image, quarantine instead of overwriting later legitimate changes.
5. Treat notifications as side effects that may already have been delivered; do not blindly delete or replay them during reorg recovery.
6. Keep external chain state authoritative for transaction outcome, while the local journal records exactly what the application changed.
7. Do not automatically reverse role changes, platform pause state, approvals, transfers, issuance or retirements until later-operation dependencies and chain canonicality are proven.
8. Keep blockchain disabled; no deployment, merge or activation is authorized by this mapping.

## Remaining implementation order

1. Run the additive migration against a separately copied version of the actual Windows SQLite database; never test against the original.
2. Extend transfer and retirement route tests to cover delegated flows, reverted receipts, event mismatch and every journal-write rollback boundary.
3. Build a journal validator and compare-before-restore planner. It must validate schema version, allowlisted identifiers, row keys, image hashes, expected after-images and dependency groups.
4. Reverse affected operations in descending canonical execution order and replay canonical operations in ascending order only when all dependencies are safe.
5. Quarantine the complete dependent operation set whenever later non-chain changes or incomplete/legacy journals prevent a safe restore.
6. Keep Master Admin role and platform-control state governed by canonical chain replay and Master Admin authority; recovery must never synthesize or grant governance permissions.

## Verification boundary

GitHub Actions run #376 for commit `8f1e6aeef34e6f026ab66f5a1fe8b12fef6c7f10` passed all three jobs. The subsequent documentation-only commit records that result. This source map is a design artifact, not test evidence. The existing Windows SQLite database has not been migrated in this environment; validate only against a separately copied database file, never the original.
