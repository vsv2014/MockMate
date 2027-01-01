# Durable usage leases

Status: implemented for the managed streaming-STT gateway and covered by file-store/gateway regression tests. Real Mongo multi-instance and provider-invoice acceptance remain external evidence gates.

## Contract

Usage counters and their lease records are stored together in the existing `Usage` row. This avoids a second transaction system and makes each state transition a single atomic document update in Mongo. The file backend uses the existing serialized mutation/rollback path and is intended for one process only.

A reservation has a caller-generated `leaseId` and an unguessable `ownerId` for the executor. Its state machine is:

```text
reserved --owner + unexpired dispatch--> dispatched
reserved/dispatched --refund intent--> closing --atomic refund--> settled
reserved(expired) ------------------------> closing ------------------> settled
```

- `reserveUsageLease` atomically checks the existing plan cap, increments the appropriate counter, and persists the lease. Reusing the same lease ID with the same reservation is idempotent; conflicting reuse is rejected.
- `markUsageLeaseDispatched` requires the owning executor and an unexpired `reserved` lease. It is written **before** any provider connection. A crash after this write remains charged; a crash before it can be refunded safely.
- `requestUsageLeaseSettlement` durably records the refund amount before `settleUsageLease` applies it. If the process stops between those writes, reconciliation can finish the same refund once.
- `settleUsageLease` is idempotent. Concurrent callers cannot decrement the counter twice. Zero-refund settlement is also recorded so full consumption does not remain active forever.
- `reconcileUsageLeases` refunds only expired `reserved` leases and due `closing` leases. It never guesses usage for a `dispatched` lease. Provider-reported usage or another authoritative settlement is required for that case.

The backend runs one reconciliation pass at startup and a watchdog every `USAGE_LEASE_RECONCILE_MS` milliseconds (default `60000`; `0` disables only the periodic pass). Reconciliation is bounded to 100 candidate rows per pass. Settlement failures are counted and logged without logging account content or credentials.

## Migration and compatibility

The `leases` array is additive. Existing usage counters are preserved. Mongo uses a partial unique index on `leases.leaseId` so rows without leases and empty arrays do not collide. No renderer, provider-key, ticket, or plan-schema change is required.

The streaming gateway uses durable leases when the store exposes the complete contract. Older local/test stores retain the previous reserve/release fallback; a partial durable contract fails closed instead of silently mixing accounting paths. Uploaded transcription and managed LLM reservation paths still use their existing counter contract and are not claimed as migrated by this change.

## Verification

```bash
node --version # Node 24 required by the repository
npx vitest run backend/src/usageLeases.test.js backend/src/managedSttGateway.test.js
npx vitest run backend/src
npm run verify:architecture
npm run verify:duplication -- --base origin/main
```

The regression suite covers persistence, idempotent reservation, ownership-checked dispatch, restart plus concurrent reconciliation, exactly-once refunds, dispatched-work conservation, and provider-spend prevention after lease expiry. `backend/src/store.mongo.integration.test.js` contains the corresponding real-Mongo cases; they skip unless `MOCKMATE_MONGO_INTEGRATION_URI` is supplied.

## Remaining acceptance gates

- Run the real-Mongo cases against a multi-instance deployment, including index creation on existing data and concurrent reconcilers.
- Reconcile provider invoices/usage with settled leases; never automatically refund uncertain dispatched work.
- Define settled-lease retention/pruning and audit retention before high-volume deployment.
- Migrate uploaded transcription and managed LLM paths to the same lease contract, including top-up and retry ownership.
- Close the separate process-local active-stream limit and physical/hosted STT acceptance gates.
