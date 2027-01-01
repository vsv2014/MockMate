# Durable STT stream slots

Status: stream-slot implementation on `arena/durable-usage-leases`. This document describes simultaneous provider-connection limits, not monthly usage-lease accounting. Hosted MongoDB, multi-instance load-balancer, deployment, and Deepgram acceptance remain external evidence gates.

## Contract

The managed gateway defaults to **two open streams per authenticated user** and **256 open streams globally**. A stream claim contains the user ID, a random stream ID, a random owner ID, and an expiry. Claims are acquired before the WebSocket handshake and before any Deepgram provider connection.

- **Acquire:** expired claims no longer consume capacity. Mongo uses a conditional update on one singleton `stt_stream_registry` document to check both the per-user and global counts atomically. The file adapter uses its serialized mutation path and is intended for one process only.
- **Heartbeat:** only the owning, unexpired claim can be extended. Heartbeats are monotonic and cannot revive an expired claim or adopt a replacement owner's claim.
- **Release:** cleanup and shutdown release only the matching owner identity. A stale different-owner process cannot remove a replacement claim.
- **Reconcile:** startup and the existing watchdog reclaim bounded sets of expired claims. Mongo reconciliation includes the expiry in both the candidate predicate and removal predicate, so a concurrent heartbeat or reassignment makes the removal a no-op.
- **Fail closed:** storage failures reject the upgrade or close the stream rather than opening an unmetered provider connection. Claims have a 30-second TTL and the gateway heartbeats every 10 seconds while active.
- **Shutdown race:** if the socket closes while durable dispatch is pending, startup rechecks `closed` before constructing Deepgram. Cleanup still settles the reservation; no provider is started for a closed socket.

Stream slots and monthly usage leases are separate records and state machines. A slot limits simultaneous connections; a usage lease meters audio consumed by a connection. This increment does not repeat or alter the completed usage-lease accounting migration.

## Storage and compatibility

Mongo stores claims in the additive `stt_stream_registry` collection under the singleton ID `global`. The file adapter stores them in `sttStreamSlots` in the existing local `auth-db.json`. Existing user, ticket, usage, and lease records are preserved. The existing LiveKit/Deepgram renderer and canonical connector boundaries are unchanged.

The file adapter is not a distributed-lock implementation. Multi-process correctness requires the shared Mongo registry; hosted deployment must also verify index creation/migration and rolling-upgrade behavior.

## Local verification — 2027-01-01

All commands used Node 24. The following are local synthetic/file-store or temporary-MongoDB results, not hosted acceptance:

| Check | Result |
|---|---|
| Gateway + file-adapter focused suite | **35/35 passed** |
| Real-Mongo integration suite | **17/17 passed** against `mockmate_stream_tests` |
| Independent-process suite | **3/3 passed** against `mockmate_stream_multiprocess`, including `SIGKILL` recovery and stale-operation fencing |
| Full backend suite with real Mongo | **24 files / 186 tests passed** against `mockmate_backend_full` |
| Root suite without the integration URI | **224 files / 2,105 tests passed; 2 files / 20 tests skipped** |
| Architecture boundary check | **281 modules, 9 canonical contracts, 8 owned exceptions** |
| Duplication check against `origin/main` | **503 files compared; 0 unapproved pairs** |
| Direct backend process | Startup reclaimed **1** expired claim; `/health` and `/ready` returned **200**; watchdog reclaimed **3** newly expired claims; registry ended with **0** claims; `SIGTERM` drained and exited with **code 0** |
| Public-boundary check with candidate files in a temporary Git index | **Passed**; the real index was not changed |

The ordinary public-boundary command treats the four new source/test files as untracked until they are committed. The temporary-index check verifies their contents without staging or committing them.

The cross-instance cap regression was also run against prior HEAD: the third socket opened (`expected 'opened' to be 'rejected'`), while the candidate rejected it. A separate deterministic shutdown/dispatch regression failed before the guard by constructing one provider after socket closure, then passed with zero provider constructions after the guard.

Relevant suites are `backend/src/managedSttGateway.test.js`, `backend/src/sttStreams.test.js`, `backend/src/sttStreams.multiprocess.test.js`, and `backend/src/store.mongo.integration.test.js`. Shared temporary file-store setup lives in `backend/src/test-utils/fileStoreFixture.js`.

## Remaining acceptance gates

- Run the same cap, heartbeat, expiry, reassignment, and crash tests against hosted MongoDB with multiple deployed processes behind a load balancer.
- Verify production index creation/migration, rolling upgrades, watchdog behavior, and clean draining on the hosted runtime.
- Obtain authorized Deepgram/provider acceptance and invoice/usage reconciliation; local provider stubs do not prove provider compatibility or billing.
- Keep the file adapter restricted to one process and do not infer hosted multi-instance certification from local tests.
