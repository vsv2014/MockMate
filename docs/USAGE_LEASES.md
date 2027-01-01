# Durable usage leases

Status: implemented for the managed streaming-STT gateway, direct-grant compatibility path, upload transcription (including duration top-ups), and managed LLM reservations. Local file-store and synthetic provider regressions cover these adapters; the real-Mongo integration suite passed 17/17 on 2027-01-01, and the earlier shared-store two-process crash/watchdog rehearsal covered the common lease store. Hosted multi-instance deployment and provider-invoice acceptance remain external evidence gates. See `STT_STREAMS.md` for the separate simultaneous-stream slot contract.

## Contract

Usage counters and their lease records are stored together in the existing `Usage` row. This avoids a second transaction system and makes each state transition a single atomic document update in Mongo. The file backend uses the existing serialized mutation/rollback path and is intended for one process only.

A reservation has a caller-generated `leaseId` and an unguessable `ownerId` for the executor. Its state machine is:

```text
reserved --owner + unexpired dispatch--> dispatched
reserved/dispatched --refund intent--> closing --atomic refund--> settled
reserved(expired) ------------------------> closing ------------------> settled
reserved(providerAttempted, expired) -----> closing (zero refund) ------> settled
dispatched(expired) ---------------------> closing (zero refund) ------> settled
```

- `reserveUsageLease` atomically checks the existing plan cap, increments the appropriate counter, and persists the lease. Reusing the same lease ID with the same reservation is idempotent; conflicting reuse is rejected. A post-provider duration top-up carries `providerAttempted: true`, so it can never be refunded as untouched work, including during crash recovery.
- `markUsageLeaseDispatched` requires the owning executor and an unexpired `reserved` lease. It is written **before** any provider connection. The gateway extends the dispatched lease through the permitted stream plus a grace period. A crash after dispatch is therefore settled conservatively as fully consumed after that deadline; a crash before dispatch can be refunded safely.
- `heartbeatUsageLease` extends only an owned, live `dispatched` lease and never shortens its deadline. It cannot revive a pre-dispatch, expired, closing, or settled lease. LLM, direct-grant, and upload request owners heartbeat while work is active; a crashed owner stops heartbeats and becomes eligible for conservative reconciliation.
- `requestUsageLeaseSettlement` durably records the refund amount before `settleUsageLease` applies it. If the process stops between those writes, reconciliation can finish the same refund once.
- `settleUsageLease` is idempotent. Concurrent callers cannot decrement the counter twice. Zero-refund settlement is also recorded so full consumption does not remain active forever.
- `reconcileUsageLeases` refunds expired ordinary `reserved` leases and due `closing` leases. An expired `dispatched` lease, or an expired `reserved` lease marked `providerAttempted`, is closed with a zero refund and recorded as fully consumed; it is never automatically refunded because provider usage is uncertain. Any other outcome requires a separate authoritative provider reconciliation process; this automatic path does not perform one.

The backend runs one reconciliation pass at startup and a watchdog every `USAGE_LEASE_RECONCILE_MS` milliseconds (default `60000`; `0` disables only the periodic pass). Reconciliation is bounded to 100 individual lease candidates per pass in both backends; multiple leases in one usage document do not reduce the cap. Settlement failures are counted and logged without logging account content or credentials.

## Migration and compatibility

The `leases` array is additive. Existing usage counters are preserved. Mongo uses a partial unique index on `leases.leaseId` so rows without leases and empty arrays do not collide. No renderer, provider-key, ticket, or plan-schema change is required.

The shared executor uses durable leases when the store exposes the complete contract. Older local/test stores retain the previous reserve/release fallback; a partial durable contract fails closed instead of silently mixing accounting paths. The streaming gateway reserves per socket, the direct-grant path settles zero-refund consumption after a successful mint and refunds failed mints, upload top-ups settle independently, and LLM requests settle actual consumption or refunds cancellation. Response hooks provide a final refund safety net for unfinished request reservations.

## Verification

```bash
node --version # Node 24 required by the repository
npx vitest run backend/src/usageLeaseExecutor.test.js backend/src/usageLeases.test.js backend/src/managedSttGateway.test.js backend/src/meteringDurable.test.js backend/src/routes/transcribeDurable.test.js
npx vitest run backend/src
npm run verify:architecture
npm run verify:duplication -- --base origin/main
```

The regression suite covers persistence, idempotent reservation, write-failure rollback, ownership-checked dispatch, dispatched-only monotonic heartbeats, restart plus concurrent reconciliation, exactly-once refunds, stale dispatched-lease recovery, per-lease candidate caps, provider-attempted top-up recovery, partial-contract fail-closed behavior, concurrent settlement, LLM consumption/cancellation, grant success/failure, and upload success/failure/top-up cases against the real file store with synthetic providers. `backend/src/store.mongo.integration.test.js` contains the corresponding real-Mongo cases; they skip unless `MOCKMATE_MONGO_INTEGRATION_URI` is supplied. On 2027-01-01 the current adapter integration suite passed **17/17** against temporary MongoDB 7.0.14 (`mockmate_stream_tests`). The earlier shared lease milestone passed 15/15; neither local result is a hosted deployment certification, and the separate stream-slot SIGKILL test is not a usage-lease crash rehearsal.

## Local crash and two-instance rehearsal

On 2027-01-01, a scratch runner outside the repository used temporary MongoDB 7.0.14 and the real backend server. A lease-owner process was killed with `SIGKILL` while holding one expired reserved lease and one expired dispatched lease. Two backend processes then started against the same temporary MongoDB; startup reconciliation settled the reserved lease with a 30-unit refund and the dispatched lease with a zero refund. A third reservation, still live at startup, was subsequently settled by the periodic two-instance watchdog. The final counter was 30, both lease reasons were recorded, and both servers drained cleanly with `SIGTERM`. This verifies local crash recovery and concurrent server reconciliation; it does not verify hosted MongoDB, production index migration, or provider invoices.

## Remaining acceptance gates

- Repeat the real-Mongo cases and crash/two-instance rehearsal against hosted MongoDB, including index creation or migration on existing production data and concurrent reconcilers. The local temporary-MongoDB evidence does not close this gate.
- Reconcile provider invoices/usage with settled leases; never automatically refund uncertain dispatched work.
- Define settled-lease retention/pruning and audit retention before high-volume deployment.
- Repeat the adapter-specific usage-lease crash/two-instance rehearsal after this increment; the 17/17 real-Mongo run and separate stream-slot SIGKILL test do not certify usage-lease crash recovery.
- Complete hosted multi-instance stream-slot acceptance using `STT_STREAMS.md`, then complete physical/hosted STT acceptance gates. The local durable claims do not close that hosted gate.
