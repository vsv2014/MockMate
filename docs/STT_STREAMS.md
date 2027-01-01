# Durable STT stream slots

Status: stream-slot implementation and review on `arena/durable-usage-leases`. This document describes simultaneous provider-connection limits, not monthly usage-lease accounting. Hosted MongoDB, multi-instance load-balancer, deployment, physical audio, and Deepgram acceptance remain external evidence gates.

## Contract

The managed gateway defaults to **two open streams per authenticated user** and **256 open streams globally**. A stream claim contains the user ID, a random stream ID, a random owner ID, and an expiry. Claims are acquired before the WebSocket handshake and before any Deepgram provider connection.

- **Acquire:** Mongo atomically evaluates active per-user and global counts on the singleton `stt_stream_registry` document. Expired claims do not consume capacity. Acquisition removes only an expired claim with the same stream ID; unrelated expired claims are left for bounded reconciliation.
- **Heartbeat:** only the owning claim can be extended, and expiry is monotonic. Mongo evaluates `$$NOW` at update commit time, so a delayed heartbeat from a paused process or network partition cannot revive an expired claim.
- **Release:** cleanup and shutdown release only the matching user/stream/owner identity. A stale different-owner process cannot remove a replacement claim.
- **Reconcile:** startup and the watchdog select at most `maxCandidates` expired claims using the Mongo primary clock. Each removal is conditional on the candidate identity, exact expiry version, and expiry at commit time; a concurrent heartbeat or reassignment makes it a no-op.
- **Fail closed:** storage failures or an incomplete store contract reject the upgrade or close the stream rather than opening an unmetered provider connection. Claims have a 30-second TTL and the gateway heartbeats every 10 seconds while active.
- **Shutdown race:** if the socket closes while durable dispatch is pending, startup rechecks `closed` before constructing Deepgram. Cleanup still settles the reservation; no provider is started for a closed socket.
- **Account revocation:** account deletion removes the user's durable claims. The gateway re-reads the account and heartbeats the owned claim after startup awaits and immediately before provider construction, then repeats that check after construction and before provider activation or buffered-audio forwarding. Active-stream heartbeats perform the same account/claim revalidation. A missing account closes with **4001**; a missing/expired claim closes with **1013**. Cleanup, provider close, and quota settlement/refund are settled once through the existing lifecycle. Later revocation is bounded by the heartbeat interval; immediate hosted push delivery is not claimed.

Stream slots and monthly usage leases are separate records and state machines. A slot limits simultaneous connections; a usage lease meters audio consumed by a connection. This review does not restart or alter the completed usage-lease accounting audit.

## Clock skew, contention, and upgrades

Mongo claims use epoch-millisecond numbers, including legacy numeric rows. Aggregation converts numeric and Date values with the database clock; reconciliation additionally reads `hello.localTime` for candidate selection. Caller-supplied timestamps are not authoritative for Mongo expiry. The file adapter retains its deterministic injected clock and is explicitly single-process only.

The singleton document update is the registry mutex for both caps and same-stream ownership. Concurrent writers cannot overshoot either cap, and same-stream contenders cannot both acquire different owners. Acquisition does not perform an unbounded `$pull` of expired claims.

The registry is additive: unrelated fields and existing claims are preserved during upgrades. A new gateway with an old store that lacks stream methods fails closed before quota/provider spend. **Mixed old and new gateway binaries are not cap-safe:** old binaries use process-local limits and do not acquire durable claims. Drain old gateway instances before relying on the global cap during a rolling upgrade; this remains a hosted deployment gate, not a claim of mixed-version certification.

## Duo/Room audio topology

Duo and Room keep LiveKit room audio separate from transcription. `RoomAudioRenderer` renders room participants; `useDeepgram` captures the local microphone and sends PCM16, 16 kHz, mono frames through the managed `/api/stt-stream` gateway. Managed mode does not expose a direct Deepgram token. The gateway validates the same PCM format before connecting to Deepgram, so the stream-slot change does not reroute LiveKit audio or require a Duo/Room topology change. Physical microphone, echo, and meeting-audio acceptance remains a separate device/provider gate.

## Local verification — 2027-01-01

All commands used Node 24 and temporary local MongoDB 7.0.14 unless noted. These are local synthetic/file-store or temporary-MongoDB results, not hosted acceptance.

| Check | Result |
|---|---|
| Focused gateway + Electron updater cold-load suites | **2 files / 52 tests passed** on the final revocation diff |
| Focused real-Mongo integration + independent-process suites | **2 files / 25 tests passed** against `mockmate_revocation_focus` |
| Full backend suite with real Mongo | **24 files / 208 tests passed** against `mockmate_backend_revocation_final_3`, using serial file execution |
| Full root suite with real Mongo | **226 files / 2,148 tests passed** against `mockmate_root_revocation_final_3`, using serial file execution; includes the Electron updater cold-load case |
| Account-revocation matrix | legacy and durable-lease variants cover deletion before identity lookup, startup identity/dispatch races, final claim check, asynchronous construction, active streams, and a second gateway instance; additional cases cover an active claim removal and a startup claim expiry with the account still present; assertions cover **4001/1013**, provider construction/activation/audio gates, exactly-once provider close, and exactly-once refund |
| Mongo deletion transaction regression | the registry `$pull` receives the deletion session and removes only the deleted account's claims |
| Singleton contention regression | **24 same-stream contenders; one owner, 23 conflicts** |
| Bounded cleanup regression | five expired rows retained by acquisition; reconciliation removed **2**, then **3**, leaving only the live claim |
| Rolling compatibility regression | additive registry marker preserved; new gateway with an incomplete old store rejected before quota/provider spend |
| Final source checks | production build **2,107 modules**; Vite output **249 assets**; architecture **281 modules/9 contracts/8 exceptions**; duplication **503 files/0 unapproved pairs**; mobile typecheck/graphs and **4 files/41 tests** passed |

The Electron updater test now allows **15 seconds** for cold `electron-builder` loading. The clean full-root result verifies the regression gate under the full suite; the timeout adjustment alone is not claimed as an updater product fix.

Two red probes demonstrated the lease-fencing problems fixed earlier in this review: before the change, a skewed heartbeat revived an expired claim and one acquisition removed all five expired rows; after the change, the stale heartbeat returned null and all five rows remained for bounded cleanup. The Mongo and multiprocess regressions cover these behaviors.

Relevant suites are `backend/src/managedSttGateway.test.js`, `backend/src/sttStreams.test.js`, `backend/src/sttStreams.multiprocess.test.js`, `backend/src/store.mongo.integration.test.js`, and `src/lib/managedSttGateway.test.js`. Shared temporary file-store setup lives in `backend/src/test-utils/fileStoreFixture.js`.

## Remaining acceptance gates

- Run cap, heartbeat, expiry, reassignment, pause, and crash tests against hosted MongoDB with multiple deployed processes behind a load balancer.
- Verify production index/migration behavior and drain old gateway binaries during rolling upgrades; do not infer mixed-version cap safety.
- Complete physical Duo/Room microphone and meeting-audio acceptance, then obtain authorized Deepgram/provider acceptance and invoice/usage reconciliation. Local provider stubs do not prove provider compatibility or billing.
- Keep the file adapter restricted to one process and preserve hosted/provider blockers independently of other implementation work.
