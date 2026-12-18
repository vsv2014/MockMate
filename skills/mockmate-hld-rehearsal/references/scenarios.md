# HLD rehearsal scenarios

Present prompt + requirements first. Reveal the changed requirement only in
Phase 4. Assessor notes grade only — never shown before scoring.

## Scenario 1: Global URL shortener (foundation)

**Tags:** web, scale, caching, storage, read-heavy

**Prompt:** Design a URL shortening service like a public short-link
provider. Users create short links; redirects dominate traffic.

**Requirements:**

- R1: Create a short link for a valid long URL; return a unique short code.
- R2: Redirect with low latency; follow a configurable expiry.
- R3: Per-link access counts, eventually consistent is acceptable.

**Disclosed facts (answer only these in Phase 1):**

- "Expected traffic?" → "Read-heavy; assume 100:1 read-to-write."
- "Codes must be readable aloud?" → "Yes; Base62, 7 characters."
- "Custom aliases?" → "In scope later; design should not block them."

**Changed requirement (Phase 4):** The service goes global: users demand
sub-50 ms redirects from every continent, and one region's outage must not
break redirects.

- N1: Read path serves from regional edge/replicas with stated staleness.
- N2: Region failure degrades gracefully (stale reads or fallback), with
  the failure path named.

**Changed criteria:** regional read path (replication/staleness stated);
failure behavior (degradation, no single region dependency).

**Assessor notes (grading only):** API tier → code service (Base62
generation w/ collision check or reverse mapping) → datastore (read-optimized
KV, e.g. SQL w/ cache or Dynamo-style) → CDN/edge cache for hot links →
analytics via async queue (never inline on redirect). Capacity: derive write
QPS from read ratio, storage/day from link creation rate × retention.
Valid alternatives: token-range partitioning, pre-generated codes, DNS-level
routing. Reward explicit "hot link" cache invalidation/TTL reasoning.

**Edge cases to reward:** collision handling, expired-link behavior, cache
stampede on a viral link, counting not on the hot path.

---

## Scenario 2: Group chat platform (intermediate)

**Tags:** messaging, fan-out, presence, websockets, queues

**Prompt:** Design a chat system supporting 1:1 and group messages,
delivery/read receipts, and online presence for hundreds of millions of
users.

**Requirements:**

- R1: Messages ordered per conversation; at-least-once delivery with
  idempotent client dedupe.
- R2: Group sizes up to 10k members; fan-out strategy must be stated.
- R3: Presence is best-effort; reconnect must not lose messages.

**Disclosed facts:**

- "Message size?" → "Text ≤ 4 KB; media via separate storage service."
- "Read receipts required?" → "Yes, for 1:1; groups optional."
- "Retention?" → "90 days hot, then archive."

**Changed requirement:** A conversation spikes to 1M members (announcement
group), and a mobile client is offline for 24 hours.

- N1: Fan-out for huge groups must not amplify write cost linearly per
  member on the sender path (state pull vs push hybrid).
- N2: Long offline reconnect catches up efficiently without replaying the
  whole history to the client.

**Changed criteria:** large-group fan-out (sender-path cost bounded, hybrid
stated); offline catch-up (cursor/sync window, bounded transfer).

**Assessor notes:** connection layer (WebSocket gateways, sticky routing,
session store) → message service (per-conversation sequence/offset) →
storage (inbox/TLR model or conversation+offset index) → push queues for
small groups, pull/cursor for large → presence service separate from
message path (heartbeat + TTL). Capacity: concurrent connections ×
heartbeat rate drives gateway count; message QPS from DAU × messages/day.
Reward explicit ordering mechanism (per-conversation seq) and client
idempotency keys.

**Edge cases to reward:** duplicate on reconnect, out-of-order delivery,
gateway crash with sticky sessions, receipt storm on group open.

---

## Scenario 3: Video streaming platform (advanced)

**Tags:** streaming, cdn, encoding, upload pipeline, storage economics

** Prompt:** Design a video platform: users upload long-form videos;
viewers stream on demand with seek, and creators see per-video analytics.

**Requirements:**

- R1: Upload → transcode → publish pipeline with status visible to creator.
- R2: Streaming uses adaptive bitrate; seeks < 2 s for common clients.
- R3: Analytics (views, watch time) are queryable within 5 minutes.

**Disclosed facts:**

- "Live streaming?" → "Out of scope for v1; design must not block it."
- "Storage growth?" → "Assume stated monthly ingestion from capacity
  phase; raw retained 30 days after successful transcode."
- "Global audience?" → "Yes; primary audience split across 3 regions."

**Changed requirement:** A creator's video trends globally (10× normal
concurrency on one asset) and a regional CDN node fails during peak.

- N1: Origin protection: cache/edge absorbs the spike without transcoding
  or origin re-reads per request.
- N2: Node failure shifts load without viewer-visible outage (health
  routing, redundant cache layers), stated explicitly.

**Changed criteria:** origin shielding (cache hierarchy, TTLs, miss
behavior); failover (routing/fallback with viewer impact stated).

**Assessor notes:** upload service → async transcode queue (workers,
idempotent jobs, partial-failure retry) → packaged renditions in object
storage → CDN with per-asset TTL + shield/origin cache → analytics
stream (events → aggregation window ≤ 5 min, e.g. stream processing with
micro-batch). Capacity: ingestion GB/month → storage $; egress × bitrate
ladder → CDN cost driver; concurrent viewers × bitrate → bandwidth peak.
Reward explicit "why not transcode on read" and per-rendition invalidation.

**Edge cases to reward:** transcode failure mid-upload, seek past
un-buffered region, cache stampede at trend start, analytics lag budget.
