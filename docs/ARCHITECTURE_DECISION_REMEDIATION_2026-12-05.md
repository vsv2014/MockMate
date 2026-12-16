# Architecture decision and remediation record — 2026-12-05

> Historical decision record. The original candidate status and evidence below are retained. The ticket-ownership work subsequently merged in [PR #179](https://github.com/vsv2014/MockMate/pull/179). Consult [Architecture](ARCHITECTURE.md), [Roadmap](ROADMAP.md) and [Validation status](evidence/VALIDATION_STATUS.md) for current delivery and acceptance.

Status: candidate implementation for review. Base: `main@e411dcff790cf2c86e76e934598b4b61b571c14b`. The only open pull request at selection time was draft [#178](https://github.com/vsv2014/MockMate/pull/178), a development-only Composio compatibility fixture; it does not overlap this change.

This is the single decision/remediation record for the first consolidation phase. It separates source verification from hosted, provider and packaged-runtime evidence.

## Current architecture and ownership

```mermaid
flowchart TD
  R["Renderer · capture and run generation"] --> L["LiveSessionController · turn ownership"]
  L --> A["Shared API routes · operation dispatch"]
  A --> P["Provider adapters · text, vision, embedding"]
  R --> T["Managed STT ticket endpoint"]
  T --> M["Shared account store · hashed one-use ticket"]
  M --> W["WebSocket gateway · quota and Deepgram"]
  A --> U["Hosted meter · quota reservation"]
  W --> U
  A --> O["ARCH policy and operation metrics"]
```

| Operation | Request owner | Cancellation / timeout owner | Retry / fallback owner | Usage owner | Verified limitation |
| --- | --- | --- | --- | --- | --- |
| Text / Live hints | renderer run + shared API route | renderer abort plus API/provider signal | shared provider routing, constrained by Managed policy | hosted `checkCap` reservation and route settlement | provider/package acceptance remains external |
| Vision | renderer screenshot generation + API route | renderer abort and provider signal | vision policy/provider layer | hosted request reservation | real Windows capture/provider evidence remains open |
| Embedding | document generation + API route | API abort signal and document invalidation | embedding provider layer | hosted request reservation | current fixture evidence is mocked/offline |
| Streaming transcription | WebSocket gateway after authenticated ticket | gateway segment timer/socket close | renderer bounded reconnect; provider close classification | gateway quota reservation and settlement | crash recovery of an already-reserved usage lease remains open |
| Batch transcription | upload route | request abort + ARCH executor timeout | ARCH typed-input fallback | upload route reservation and reconciliation | provider-duration acceptance remains open |
| Evaluation | Solo request + shared API route | request/provider signal | shared provider routing | hosted request reservation | real-provider quality/cost gate remains open |

Session identity is split deliberately by boundary: the renderer owns run/generation identity; hosted auth owns account identity; the Live controller owns current turn state; the gateway owns an accepted streaming segment. The defect below was a violation because the HTTP process that issued a capability also became its hidden owner.

## Research decisions

| Source | Applicable evidence / principle | Decision for MockMate |
| --- | --- | --- |
| [AgentSysBench](https://arxiv.org/abs/2608.15127) | Agentic latency is an execution-graph property; non-LLM stages can dominate, and operation-level instrumentation is required before optimization. | **ADOPT** lifecycle/stage attribution. Do not infer Live improvement from model latency alone. |
| [AgentMesh](https://doi.org/10.1145/3828523.3857023) | Redundant work and whole-stage barriers should be removed at dataflow boundaries. Its distributed GPU runtime is not a reason to add a service here. | **ADOPT principle only**: remove hidden process affinity and keep the modular monolith. **REJECT** a new mesh/runtime. |
| [Heartbeat Thinking](https://arxiv.org/abs/2610.26233) | Reusable speculative coverage improves consistently, but final quality changes by task/model and can decline. | **EXPERIMENT only** behind existing metrics; do not expand paid speculation. |
| [Speculative Voice Agent Execution](https://arxiv.org/abs/2610.07641) | Early tool work can reduce response latency, while adversarial corrections can make speculative calls entirely wasted. | **DEFER** paid/tool speculation until measured intent stability, waste and cancellation gates exist. |
| [Real-Time Voice Agent Evaluation](https://arxiv.org/abs/2609.30798) | Timing, recovery and grounded external state must be evaluated together rather than relying on component scores or self-report. | **ADOPT** state-verified offline/hosted acceptance and preserve separate physical-device evidence. |

No research code or dependency was copied.

## ADR-001 — shared, one-use Managed STT tickets

### Classification and severity

**CONFIRMED · P1 reliability / availability.** `makeManagedSttGateway()` kept `pendingTickets` inside one Node process. `/api/deepgram-token` could run on instance A while the WebSocket upgrade reached instance B; B rejected the valid ticket with HTTP 401 before quota reservation or provider dispatch. The repository documentation already required sticky routing or a shared registry, so autoscaling correctness depended on undeclared process affinity.

Affected sources:

- `backend/src/managedSttGateway.js` — `issueTicket`, `handleUpgrade`
- `backend/src/store.js` — file/Mongo storage contract
- `api/_lib/apiRoutes.js` — `/api/deepgram-token`
- `backend/server.js` — shared route/gateway composition

### Reproduction

The new offline regression creates two gateway instances backed by one fake store, issues through A and upgrades through B.

- Affected base: `npx vitest run backend/src/managedSttGateway.test.js` failed the new cross-instance case; the consumer produced no reservation/provider attempt because its local map did not contain A's ticket.
- Candidate: the focused suite passes after shared-store consumption.
- Neighboring cases: same-instance one-use/replay rejection, quota reservation, shutdown settlement, expiry and persistence remain covered.
- Failure injection: issuance-store failure returns HTTP 503; consumption-store failure rejects the upgrade before quota reservation or provider construction.

The fixture exercises the actual gateway handshake and storage methods. Its provider is intentionally stubbed, so it proves authorization and ownership—not Deepgram compatibility or hosted load-balancer behavior.

### Decision

Store only `SHA-256(ticket)` with account ID and expiry in the existing store. Issuance durably records the hash. Upgrade atomically removes it and independently checks expiry before the WebSocket handshake. Mongo uses a unique hash plus TTL cleanup; file mode implements the same contract for deterministic tests and local parity. The raw bearer ticket is never persisted.

```mermaid
flowchart TD
  H["Authenticated HTTP · issue random ticket"] --> S["Existing store · hash, account, expiry"]
  S --> X["Any backend instance · atomic consume"]
  X -->|"valid once"| Q["Gateway · reserve quota"]
  Q --> D["Deepgram stream"]
  X -->|"missing / expired / replay"| J["Reject before provider spend"]
```

Alternatives rejected:

- Keep the map and require sticky routing: smallest code, but infrastructure becomes a hidden correctness dependency and rolling restarts invalidate tickets.
- Sign a stateless ticket: cross-instance, but replay prevention still requires shared state.
- Add Redis or a ticket service: unnecessary infrastructure because Mongo/account storage is already mandatory for Managed mode.

### Migration and rollback

The Mongo collection is additive and TTL-managed; no user/session data migration is required. During a rolling deployment, tickets issued by an old instance remain process-local and expire within 30 seconds, so deploy with a short drain window. New tickets can be consumed by any upgraded instance. Rollback removes the new collection from the active path; leftover hashed records expire automatically. No renderer or BYOK protocol change is required.

### Performance and observability

The correction adds one existing-store write at ticket issuance and one atomic delete at upgrade. No provider call or paid inference was run. This phase did not claim a latency improvement: hosted Mongo p50/p95 and load-balancer measurements remain required. Log output contains neither ticket nor hash.

## Prioritized remainder

| Priority | Classification | Gap | Next acceptance gate |
| --- | --- | --- | --- |
| P0 | **FIXED in candidate** | DOMPurify and Mongoose production advisories were present on the base commit. | Root and backend production audits plus full CI are green on the candidate; continue enforcing the audit gate. |
| P1 | **CONFIRMED** | The active-stream limit remains process-local, so a user can open the per-process allowance on more than one replica. Durable quota still caps total allowance, but not simultaneous provider connections. | Add a durable active-lease contract with expiry/recovery before claiming a cluster-wide concurrency limit. |
| P1 | **CONFIRMED** | Deleting an account removes unused tickets but does not revoke an already-consumed active stream immediately. | Add account-revocation propagation if immediate termination is required; the current segment remains bounded to 300 seconds. |
| P1 | **CONFIRMED** | A process crash after streaming quota reservation can leave the conservative reservation charged; there is no durable usage-lease reconciliation record. | Failure-injection against a real Mongo replica; idempotent lease recovery compared with provider usage. |
| P1 | **CONFIRMED** | Not all text/vision/embedding/transcription operations share one execution lifecycle and normalized settlement contract. | Introduce contracts incrementally at existing adapters; demonstrate cancellation and no double retry per operation. |
| P1 | **HYPOTHESIS** | Context is assembled from multiple generation/session owners without one persisted context-version contract. Existing generation guards mitigate several stale writes. | Trace one Live and one Solo flow; reproduce a stale-context outcome before changing storage. |
| P2 | **ALREADY FIXED in source** | Screenshot queue generation and failed-second-capture progress races have guards/tests on current `main`. | Historical red/candidate/normal fixture evidence and physical capture remain separate gates. |
| P2 | **NOT APPLICABLE now** | AgentMesh-style distributed agent runtime. | Keep the modular monolith; revisit only with measured dataflow bottlenecks. |

## Evidence boundary

Continuation from 14ac323. Three gateway failure logs now record the failed stage without forwarding arbitrary exception messages. Focused gateway suite passed 19/19. Historical renderer callback fixture reruns: stale completion reduced the new count to 0 on a4ae777 and preserved 1 on 8c8e2dd. A native error cleared progress on 8c8e2dd and preserved it on b2e81f9. Empty payload replaced the answer on b2e81f9 and preserved it on 6c2d1b4. The normal queue drained 2 → 1 → 0 on the earliest and latest fixtures and on e411dcf. The fixture exercises the renderer queue callback with deferred analysis; native IPC and provider transport are simulated.

Accounting checkpoint: managedSttGateway.js reserves through reserveSttUsage, including a partial-budget retry, and releases through releaseSttUsage in normal and late-startup cleanup. Both file and Mongo backends currently accept aggregate deltas without reservation IDs. Begin the next fixture at these store methods: reserve once, restart before dispatch, reconcile twice concurrently, and assert one refund. Also exercise restart after dispatch and require unresolved consumption to remain charged until authoritative evidence arrives. No durable accounting implementation is present at this checkpoint.

### Consolidation follow-up (2026-12-05)

- SEC-01 / P0: root and backend lockfiles updated to Mongoose 8.24.12 and root DOMPurify 3.5.1, without manifest or major-version changes. Both production audit-fix checks reported zero vulnerabilities. This does not establish absence of application-level security defects.
- STT-02 / P0: ticket issuance and consumption are tracked through shutdown; pre-auth sockets are drained; expiry is rechecked after storage latency; malformed tickets are rejected before storage; and unauthenticated lookups are bounded by per-source rate, concurrency and timeout limits. Ticket storage failures return a generic public message. Hosted validation remains outstanding.
- STT-03 / evidence: a real-Mongo CI fixture now checks hash-only persistence, unique/TTL indexes, concurrent atomic consumption, expiry and account deletion. Its workflow result and a staged multi-instance load-balancer test must be recorded before this evidence gate is complete.
- Durable usage reservation recovery remains unimplemented; do not infer it from durable ticket storage. A subsequent implementation needs an idempotent reservation/settlement contract and real Mongo concurrency validation. Do not refund uncertain provider usage automatically.

Implemented and offline-tested: shared ticket ownership, single consumption, persistence/expiry, neighboring gateway accounting cases, delayed-expiry rejection, bounded unauthenticated lookup pressure and shutdown ownership. A real-Mongo fixture is included for CI, but its candidate run is pending. Not tested here: hosted Mongo with multiple deployed processes behind a load balancer, Deepgram, Managed billing reconciliation, Windows/macOS packages, signed installers, native audio or provider credentials. Unit success does not make the architecture production-ready.
