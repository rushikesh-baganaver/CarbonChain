# External ERC-1155 Event Indexer

This is a conservative, separately invoked worker. It scans confirmed TransferSingle and TransferBatch logs for the configured CarbonChain contract.

## Run

From the repository root, after installing server dependencies and configuring the existing blockchain environment:

    npm run index:blockchain --prefix server

Set CARBONCHAIN_DB_PATH to use a different SQLite database. The default is server/carbonchain.db. Set BLOCKCHAIN_DEPLOYMENT_BLOCK to the contract deployment block so the first scan does not start at genesis. If omitted, the worker starts at block 0.

## Safety behavior

- Requires the existing blockchain integration to be enabled and fully configured.
- Uses the configured confirmation threshold.
- Does not broadcast transactions or change contract governance.
- Application-originated transactions already marked CONFIRMED are recorded as APP_MANAGED and are not applied twice.
- Ordinary transfers are applied only when both addresses map to distinct CarbonChain accounts, the token maps to a known credit batch, and the sender has enough recorded credits.
- Mint, burn, unknown-token, unlinked-wallet, same-account and balance-mismatch events are recorded as REVIEW_REQUIRED. They are never silently reconciled.
- Does not alter marketplace availability, payment status, trade history or retirement totals.
- Stores event identity, block hashes and a cursor. If the indexed tip is reorganized, it searches backward up to 2,000 blocks, reverses portfolio deltas for orphaned APPLIED events, and resumes. Deeper reorganizations stop for manual recovery.

## Review queue

    SELECT * FROM blockchain_indexer_events
    WHERE status='REVIEW_REQUIRED'
    ORDER BY blockNumber,logIndex,itemIndex;

## Important limitation

This first pass is not yet production scheduling. It needs local-EVM integration tests, operator review UI, alerting, RPC failover and a reviewed finality policy before any public deployment. Keep blockchain disabled until the deployment and custody decisions are complete.
