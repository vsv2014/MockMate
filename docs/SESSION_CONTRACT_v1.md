# Session contract v1

Proposed hosted-sync contract from `cleanup/debris-166`. Current desktop SQLite storage and migration are covered in the [SQLite guide](DESKTOP_SQLITE_PILOT.md). Use the [roadmap](ROADMAP.md) for hosted delivery and the [mobile beta guide](MOBILE_BETA.md) for current mobile behavior.

## Product and ownership decisions

Desktop is local-first. SQLite in Electron main owns the local working copy and durable outbox. Mongo owns the acknowledged shared representation for accounts that explicitly enable sync. Mobile reads/writes that representation through the same versioned API. These are replicas with defined ownership, not two competing sources of truth. Guest BYOK remains local-only; sign-in alone never uploads history. Provider credentials are not session fields. Direct BYOK keys remain local; managed service secrets remain server-side.

The preservation contract is: create a local session at Start, commit captured material incrementally, finalize capture before evaluation, and attach evaluation to that same run. Failed evaluation never gates preservation. The UI must distinguish local commit, server acknowledgement, and backup; none implies the others. Disk-full or unavailable storage must produce an explicit failure and export/retry route, not a claim that data is saved.

## Wire schema

JSON schemaVersion = 1. Reject unsupported fields/versions and oversize writes with machine-readable errors; do not silently truncate. Limits below are proposed launch defaults, not current API limits.

Current compatibility note (January 2, 2027): the existing hosted/mobile implementation uses `SESSION_LIMITS.notes` = 8,000 and retains its existing trim/truncate behavior. The 32 KiB value below is a proposed v1 limit, not a claim about current deployed behavior; changing the current API to it requires a separate versioned contract decision.

| Field | Type and constraint | Ownership |
|---|---|---|
| runId | UUID generated once at Start; immutable | originating device |
| schemaVersion | integer 1 | protocol |
| owner | authenticated server principal; never trusted from body | server |
| originatingDeviceId | random installation UUID, not hardware identity | device |
| mode | live, solo, mock, coding | creator |
| source | desktop, mobile, web | creator |
| title/company/role | strings, max 160 Unicode code points each | editable with revision check |
| startedAt/endedAt | client UTC ISO timestamps, nullable endedAt | display evidence, not ordering authority |
| createdAt/updatedAt/deletedAt | server UTC ISO timestamps | server |
| captureStatus | provisional, capturing, captured, interrupted | lifecycle |
| evaluationStatus | not_requested, not_applicable, pending, scored, failed, cancelled | lifecycle |
| serverRevision | nonnegative integer, increment on committed mutation | server |
| report | null or versioned JSON object; max 256 KiB UTF-8 | evaluation mutation |
| notes | string, max 32 KiB UTF-8 | editable with revision check |
| contextSnapshot | explicit selected context; max 512 KiB UTF-8 | consent-controlled, versioned |
| turns | paginated immutable records, not one unbounded embedded array | originating stream |

Turn: {turnId: UUID, streamId: UUID, sequence: integer >= 0, role: interviewer/candidate/assistant/hint, text: string, capturedAt: ISO timestamp}. Hint is never candidate evidence. Maximum text 64 KiB UTF-8 per turn; larger capture is split into linked ordered fragments, not clipped. Batch maximum 256 KiB and 100 turns. Reject oversize batches (413) without acknowledging them. Preserve local data while resplitting. Session list never contains transcript/context bodies.

## Independent state axes

| Axis | Allowed transitions and trigger | Failure/retry | UI |
|---|---|---|---|
| capture | provisional -> capturing after local Start commit; capturing -> captured after End commit; capturing -> interrupted on restart recovery | retain committed turns; user chooses resume/finalize | Recording / Captured / Interrupted |
| evaluation | not_requested -> pending after captured commit; pending -> scored/failed/cancelled; failed/cancelled -> pending by explicit Retry; not_applicable when no candidate evidence | preserve transcript; no automatic repeated billed evaluation | Evaluating / Scored / Retry evaluation / Not scored |
| sync (local only) | local_only; queued -> syncing -> synced; syncing -> queued on transient error or failed on terminal error | persistent outbox, bounded retry; never discard local capture | Local only / Waiting to sync / Synced / Sync needs attention |

A scored session can still be queued for sync. Sync must never overwrite evaluation state. Interrupted recovery does not invent an endedAt or a candidate score. No candidate speech means captured + not_applicable, not an unsaved session.

## Protocol and concurrency

Endpoints: GET /v1/session-capabilities; PUT /v1/sessions/:runId (idempotent create); GET /v1/sessions/:runId; GET /v1/sessions?cursor=... (summaries); POST /v1/sessions/:runId/turn-batches; GET /v1/sessions/:runId/turns?cursor=...; PATCH /v1/sessions/:runId (metadata/report); DELETE /v1/sessions/:runId; GET /v1/session-changes?cursor=... (including tombstones).

Each mutation carries operationId (UUID persisted in outbox), schemaVersion, and canonical payload hash. runId identifies the session, not an individual retry. Unique (owner, runId) and (owner, operationId) constraints are mandatory. Same operationId and same hash returns its original committed acknowledgement; same ID with different payload returns 409 idempotency_conflict. Ack includes runId, operationId, serverRevision, committedAt and next change cursor. Client marks an outbox item acknowledged only after validating that acknowledgement and committing it locally.

Create, metadata, report and delete use required expectedRevision; create expects absence. Conflicts return 409 with current revision, never last-write-wins. Append batches may merge disjoint immutable turn IDs: exact duplicate is accepted, same turnId with different content is 409 turn_conflict. One originating stream writes its own sequence; another device cannot replace its transcript. Notes/report conflicts retain both local pending content and server content for explicit resolution. Partial transcript upload remains committed if report upload fails; they are separate mutations.

Mongo uses metadata, turn-batch, operation receipt and change-log collections. A mutation and its receipt/change entry commit together using transactions on a replica set; deployment must support this. Acknowledgement requires configured majority/journal durability, verified in deployment tests. This is not a backup guarantee. No unbounded transcript in a Mongo document. Quotas reject new server writes explicitly without deleting local copies or prior acknowledged material.

Server clock governs retention and change ordering. A monotonic server change sequence orders sync; client timestamps are evidence only. Cursor expiry returns full_resync_required. Delete removes content and creates a minimal tombstone; deletion wins against stale edits. Retain tombstones/operation receipts for the supported offline window (proposed 90 days). Every writer needs a server-validated sync lease bound to its device and cursor epoch; an expired lease blocks writes with full_resync_required. Older clients must full-resync before uploading. Recreation requires a new runId and explicit user action, never replay of an old create.

Retry only network/408/429/5xx, with exponential jitter 1s to 5min, Retry-After respected, no concurrent mutation for one run. Pause on 401 for sign-in; 403/409/413/quota errors need explicit resolution. Resume on network recovery and launch. Background sync is not required for local capture to work.

Capabilities advertises supported schema versions, minimum client version, payload limits, cursor/receipt retention. Incompatible clients retain local sessions and show update-required for sync. Versioned additive changes do not require a new storage engine; schema migrations remain automatic, tested and backward-compatible where practical.

## Release gates

Guest/offline start -> capture -> End -> restart preserves all committed turns. No-candidate session persists without evaluator. Evaluator failure/cancel preserves capture. Crash before/after local commit is recoverable. Lost ack replay creates no duplicate. Two-device metadata conflict loses neither draft. Delete plus stale replay does not resurrect content. Oversize batch remains local. Account switching cannot read or sync another account. Old-version import preserves all eligible raw rows. These run against packaged Windows, including disk-full and upgrade fixtures; unit tests alone are insufficient.


## Concrete wire examples

Creation uses runId as session identity and operationId as mutation replay identity. serverRevision is a monotonically increasing per-session integer, not a vector clock. The server receipt is checked before rejecting an already-committed replay for its old expectedRevision.

```json
{
  "schemaVersion": 1,
  "operationId": "4b6f8d9e-59ed-4f60-a9d7-06dbfa265d12",
  "expectedRevision": null,
  "payloadHash": "sha256-of-canonical-mutation-payload",
  "session": {
    "runId": "e52c8454-1aee-4a8e-8790-3a66a33fb8a9",
    "originatingDeviceId": "34cd0860-2751-4412-b755-947e45f4326c",
    "mode": "live",
    "source": "desktop",
    "captureStatus": "provisional",
    "evaluationStatus": "not_requested"
  }
}
```

Canonical payload hashing uses RFC 8785 JSON canonicalization, SHA-256 UTF-8, excluding payloadHash itself and transport-only credentials/lease headers. expectedRevision and operationId are included. A reused operation ID with any changed canonical mutation is rejected.

```json
{
  "schemaVersion": 1,
  "runId": "e52c8454-1aee-4a8e-8790-3a66a33fb8a9",
  "operationId": "4b6f8d9e-59ed-4f60-a9d7-06dbfa265d12",
  "serverRevision": 1,
  "committedAt": "2026-10-13T12:00:00Z",
  "nextCursor": "opaque-server-change-cursor"
}
```

Transcript batches carry the same envelope with a new operationId and turns array; each turn has turnId, streamId, sequence, role, text and capturedAt. Independent device streams are retained, not interleaved by client clocks; cross-stream display ordering is server commit order with explicit stream labels. Changing an already-uploaded turn requires a distinct correction event, not overwriting immutable content. Delete is a revision-checked mutation; its separate tombstone contains owner, runId, deletedAt, serverRevision and operationId, never transcript content. No last-write-wins for notes/report; 409 requires explicit conflict resolution.

New runs use UUIDs. Existing local/P0 run IDs remain stable opaque identifiers (max 180 characters) through import; the v1 server must accept this compatibility form instead of breaking diagnostic joins.

## Desktop and mobile authentication

Current backend signs/verifies JWT with sub and tv in backend/src/middleware/auth.js. Desktop stores a token in auth-token.bin (electron/main.cjs); mobile stores its token in Expo SecureStore (mobile/src/api.ts). This does not prove they authenticate to the same deployed issuer: desktop can use its local account backend and a different JWT secret/user store.

Sync must authenticate against the selected hosted account service. A local-account JWT is not forwarded as if it were a hosted JWT. Both clients send the hosted Bearer token; the server verifies signature, expiry, token version and tenant ownership. Guest/local-account transfer to a hosted account requires explicit selection. Token expiry pauses sync, not SQLite capture. Offline authenticated-profile access is a separate auth-UX gate; the current AuthGate can still require /me and must not be described as fully offline-capable for signed-in users.
