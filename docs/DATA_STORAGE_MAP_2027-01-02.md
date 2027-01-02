# Data storage map: local-only stores → MongoDB (design notes)

Date: 2027-01-02 · Branch: `arena/b749afa9-mockmate` · Starting commit: `1b15c28`
Owner direction being implemented (audit section T.1): **user data must live in MongoDB on Railway, not only on the device.**

This document is a **design note, not an implementation**. No migration code was written in this step.

Every "verified" statement below was read from this checkout. Line references are to commit `1b15c28`.

---

## 0. What was verified first (so the map is not guesswork)

| Check | Command | Result |
| --- | --- | --- |
| Unit suite baseline | `npx vitest run` | **306 test files passed, 2 skipped · 2,883 tests passed, 25 skipped · exit 0** (80.2 s). Ran on Node `v22.22.3`; `package.json` requires `>=24 <25`, so this is a Node-22 run, not the CI Node-24 run. |
| Who writes to the hosted session API | `grep -rn "'/sessions" src/ mobile/src/` | Only `mobile/src/api.ts:315,340`. **No desktop or web code posts to `/sessions`.** |
| Store mode reported by `/ready` | read `backend/src/health.js:48-56`, `backend/src/store.js:1461-1468` | `store: storeMode()`, and `storeMode` returns `'mongo'` only when `MONGO_URI` is set. Owner's claim confirmed. |
| Deps install | `npm ci` | **failed** (`ffmpeg-static` postinstall: `UNABLE_TO_VERIFY_LEAF_SIGNATURE` — outbound network is restricted). `npm ci --ignore-scripts` succeeded (619 packages). Not a repo defect; an environment limit. |

---

## 1. Inventory: what is on the device today

Account-scoped localStorage keys are `name::<account-scope>` (`src/lib/accountScope.js`, `STORAGE_SCHEMA_VERSION = 4`). The four stores named in T.2, plus the neighbouring stores a sync design has to mention:

| # | Store | Local location (verified) | Server equivalent today | Gap |
| --- | --- | --- | --- | --- |
| 1 | Session history | `src/history.js:9` `mm-sessions` (cap 60 rows / 90 days, lines 16-18); desktop SQLite pilot `electron/session-store.cjs:23-25` (`sessions`,`turns`,`imports`) | `Session` model + `/sessions` CRUD (`backend/src/routes/sessions.js`) | Desktop/web never call it |
| 2 | Profile | `src/lib/profile.js:4` `peerMockProfile` | `PATCH /me` (`backend/src/routes/me.js:33`) | **Field coverage mismatch** — see §3.2 |
| 3 | Saved jobs | `src/savedJobs.js:7` `mm-saved-jobs` (cap 500, line 11) | **none** | No collection, no route |
| 4 | Live checkpoints | `src/lib/liveCheckpoint.js:9-11` `mm-live-checkpoint-v1` (12 h TTL, 60 rows) | `/companion` is a *different* thing (one Q&A hint, `models/LiveCompanion.js`) | No crash-recovery store server-side |
| 5 | Solo draft | `src/history.js:11` `mm-solo-draft::<scope>` (24 h) | none | T.1 exception (transient) |
| 6 | Documents + vector index | `mm-docs`, `mm-docs-index-v1` (`src/lib/docs.js`, 4 MB byte budget) | `Document` model + `/documents`, cap 20 (`models/Document.js:3`) | Cap mismatch: local has no 20-document ceiling |
| 7 | Interview kits | `mm-interview-kits` | none | user-generated, in scope of T.1 |
| 8 | Career draft | `src/lib/careerDraft.js:7` `mm-career-draft` | none | holds pasted JD text |
| 9 | BYOK provider keys | Electron `safeStorage` | **must not** go to Mongo without a decision | T.1 exception |
| 10 | Local recordings | `userData/recordings`, AES-GCM, no upload path | none | T.1 exception |

Deletion already reaches local storage: `purgeScopedStorage()` (`src/lib/accountScope.js:94`) removes every `::<scope>` key after `DELETE /me` succeeds (`src/auth/api.js:295`).

---

## 2. Cross-cutting rules any of these syncs must obey

1. **Scope → user id.** The client account scope is not a Mongo ObjectId. Every route keeps deriving `req.userId` from the bearer token (`middleware/auth.js`) and filters by it — never trust a client-supplied owner.
2. **Idempotent writes.** Sessions already solve this with `revision` + `expectedRevision` → 409 (`routes/sessions.js:88-99`). Reuse that pattern; do not invent a second conflict rule per store.
3. **Server-owned limits.** `shared/contracts/session.js` `SESSION_LIMITS` is the single source; the desktop payload is *not* already inside it (see §3.1 clip sizes).
4. **Deletion coverage.** `DELETE /me` purges `Session`, `Document`, `LiveCompanion`, `User`, `Usage`, `SttTicket`, stream-registry claims and partner rows. Any *new* collection must be added there, and to `me.delete.test.js`, in the same PR.
5. **Local stays as cache, not as the record.** Once a store is synced, the local copy is a cache with a `syncedAt` marker; the server copy is the one account deletion and export act on.

---

## 3. Design note per store

### 3.1 Session history (desktop + web → Mongo)

**Target schema.** Reuse `models/Session.js`; do not create a second session model. Verified shape differences that must be closed first:

| Desktop row (`src/history.js`, `liveSessionPersistence.js`) | `Session` schema | Action |
| --- | --- | --- |
| `runId` like `rehearsal_…`, `solo_…` | `_id` is an ObjectId | Keep `runId` as a new unique-per-user `clientRef` string field; do not fake ObjectIds |
| `report` (full evaluation), `config`, `profile`, `setup`, `captureStatus`, `evaluationStatus` | `score` (Mixed, ≤32 KB), no config/profile/status | Map `report → score`; add `captureStatus`/`evaluationStatus` enums; `config`/`setup`/`profile` snapshot either dropped or moved to a `setup` Mixed field — **decision recorded below (§5, D-1)** |
| transcript roles include `hint` (`src/lib/liveCheckpoint.js:100`) | `TRANSCRIPT_ROLES = interviewer/candidate/assistant` | Map `hint → assistant` + `kind: 'answer'` before POST, or `normalizeTranscript` silently drops the turn |
| 60 rows / 90 days locally; SQLite 10,000 sessions, 512 MiB/scope | 500 hosted per user (`routes/sessions.js:9`), `transcriptTurns ≤ 200` | Backfill must page and stop at the cap, and *report* the surplus rather than failing |

**API.** `GET/POST/PATCH/DELETE /sessions` already exist and are scoped. Needed: `POST /sessions:import` (batch, idempotent by `clientRef`, returns per-row accepted/rejected) — or reuse `POST /sessions` per row with a client ref. Prefer the batch route: a 60-row backfill at one request per row is 60 authenticated writes per device.

**Offline behaviour.** Unchanged reads from SQLite/localStorage. Writes queue in an outbox keyed by `clientRef`; replay on reconnect; 409 → re-read and keep the newer `updatedAt`. Offline mode is a **cache**, which is exactly the T.1 exception that needs the owner's yes (§5, E-3).

**Migration plan (not implemented).**
1. Add `clientRef` (+ unique index `{user, clientRef}`) and the two status fields; ship server-side first, additive only.
2. New desktop sessions write-through: local commit first (no behaviour change), then one POST; failure → outbox, never a local-write rollback.
3. One-time backfill per account scope: read SQLite (`list`, 100/page) or legacy localStorage rows, convert, batch-import, verify `imported + rejected === localCount`, then mark scope `migrated` in `accountScope` (next `STORAGE_SCHEMA_VERSION` = 5).
4. Keep local rows read-only for one release; delete local copies only after a verified export exists (§4).
5. Do not delete the `mm-sessions-corrupt-backup-v1` bytes until step 4 completes.

### 3.2 Profile → `PATCH /me`

**Schema.** `PATCH /me` accepts only `name, currentRole, targetRole, yearsExp, language, resume` (max lengths at `routes/me.js:33`) plus `preferences` through the allowlist in `shared/preferences/index.js` (`HOSTED_PREFERENCE_KEYS = mobilePlaybook, mobileResponseStyle`; `theme`/`sttLanguage` are device-only by design).

The local profile also holds `targetCompany, jobDescription, customPrompt, interviewType, voiceStyle, focus, resumeBackup` — **none of these are accepted by the server today, and unknown keys are silently ignored.** So "profile is in Mongo" is only true for six fields.

**API.** Two options: (a) extend the `/me` allowlist with the seven missing fields; or (b) keep `/me` as identity and add `PUT /me/career` for the interview-preparation fields. Recommended: (b) for `jobDescription`/`customPrompt`/`resumeBackup` (large, unbounded-ish text), (a) for the four small scalars. `resume` already has two homes (`user.resume` at 300 KB and `SESSION_LIMITS.resume` at 40 KB) — pick one owner before syncing or the two will disagree.

**Offline.** Profile edits are small; keep the local copy as cache, last-write-wins by `updatedAt` with an `expectedRevision` guard added to `/me`.

**Migration.** On first authenticated boot after sign-in, `GET /me`, diff the seven fields, push local-only values, pull server-only values, store a `profileSynced::<scope>` marker. Never overwrite a non-empty server field with an empty local one.

### 3.3 Saved jobs → new collection + new route

Nothing exists server-side. `/api/jobs` ranking and the Sprouts partner route serve *search*, not the user's bookmarks.

**Schema (`SavedJob`).** `user` (ObjectId, indexed), `jobRef` (the local dedupe key: job id, else apply URL — `savedJobs.js:19`), `title`, `company`, `url`, `status` enum `['interested','applied','interviewing','offer','passed']` (`savedJobs.js:13`), `notes` (cap, mirror `SESSION_LIMITS.notes` 8,000), `source`, `savedAt`, `revision`, timestamps. Indexes: unique `{user, jobRef}` (server-side mirror of the local dedupe), `{user, savedAt:-1}`. Cap: 500 per user, mirroring `SAVED_MAX`, enforced like the document-slot cap (atomic, not count-then-write).

**API.** `GET /saved-jobs`, `PUT /saved-jobs/:jobRef` (upsert with `expectedRevision`), `DELETE /saved-jobs/:jobRef`. Add to the Mongo-only mount block (`backend/server.js:243-256`) and to `DELETE /me`.

**Offline.** Bookmarks are the most offline-friendly store: local-first write, queue the mutation, replay. The 500-cap eviction must become *explicit* (local today silently `.slice(0, 500)`); with a server copy, eviction should be a user action, not a surprise.

**Migration.** One-shot: `loadSavedJobs()` → `PUT` each row (≤500 requests, or a batch route) → verify count → mark scope migrated. Status values outside the enum are coerced to `interested` exactly as the local module does today.

### 3.4 Live checkpoints → server draft

The checkpoint exists because the renderer can crash mid-interview (`src/lib/liveCheckpoint.js:1-5`); a crash on another machine currently loses nothing but also recovers nothing.

**Design decision.** Do **not** add a `LiveCheckpoint` collection. The content is a partial session transcript, so model it as a `Session` in progress: add `status: ['in_progress','complete']` to `Session`, upsert the checkpoint into the draft row on a throttle (e.g. every N turns), and let the finished run PATCH the same row. `/companion` stays what it is (one ephemeral hint with a TTL index) and is not the recovery store.

**Why not a separate store:** a second transcript store means a second deletion path, a second retention question and a second export. Recovery semantics stay identical: bounded rows, no audio, no provider payloads, no credentials.

**Blocked.** The upload cadence and whether an in-flight transcript may leave the device at all is the **"transient audio/capture" T.1 exception (§5, E-2)** — the text is derived from live capture. Nothing here is implemented until the owner answers.

**Offline.** Unchanged: local checkpoint stays the primary recovery path; the server draft is best-effort.

### 3.5 Adjacent stores (short dispositions)

- **Documents**: already server-backed; the real work is reconciling the local 4 MB/24-entry index budget with the server cap of 20 and the 300 KB text limit.
- **Interview kits, saved playbooks, duo history, career draft**: user-generated under T.1. Cheapest order after the four named stores: kits → playbooks → career draft → duo history.
- **Product insights / diagnostics** (`mm-product-intel-*`): opt-in telemetry, not user content — keep device-local; the opt-in flag itself belongs on the profile.

---

## 4. Export and deletion, per store (feeds step 2)

| Store | Export route (from step 2) | Deleted today? |
| --- | --- | --- |
| Account, usage, STT tickets, stream claims | `GET /me/export` + `/me/export/usage` | yes (`store.deleteUser`, both backends) |
| Sessions (hosted, mobile) | `GET /me/export/sessions` | yes (`DELETE /me` transaction) |
| Documents (hosted) | `GET /me/export/documents` | yes |
| Live companion | `GET /me/export/companion` | yes |
| Commercial ledger rows | `GET /me/export/commercial` | **yes now** — see §6 |
| Partner/pilot rows | pilot-scoped `/api/partners/institutional/me/export` | yes (`partnerStore.purgeUser`) |
| Session history (local, desktop/web) | merged client-side by `src/lib/accountExport.js` | yes, `purgeScopedStorage` after `DELETE /me` |
| Profile (local extras) | merged client-side | yes (same purge) |
| Saved jobs | merged client-side | yes (same purge) |
| Live checkpoint | merged client-side | yes (same purge) |
| BYOK keys, connector vault | deliberately not exported | yes (`electronAPI.connectors.request({op:'purge'})`) |
| Local recordings | user-chosen MP4 export | yes, fail-closed before the server call |

**Consequence, after step 2.** A single export now merges the hosted sections with this device's stores (`src/lib/accountExport.js`, wired in `src/Account.jsx`). A second machine still contributes nothing until §3 lands — exporting from device A cannot include device B's local rows. Details, evidence and what remains: `docs/PRIVACY_EXPORT_RETENTION_2027-01-02.md`.

---

## 5. What is blocked on the owner (T.1 exceptions), and what each answer unblocks

| ID | Exception | Blocks | What the answer decides |
| --- | --- | --- | --- |
| **E-1** | **BYOK provider keys on desktop** | Nothing in §3.1–§3.4. Recorded so no implementer "helpfully" moves them. | Whether keys ever leave the device. Server-side custody contradicts the BYOK promise and turns MockMate into the holder of the user's billing-bearing credentials. Recommendation: keep local, document as a deliberate carve-out. |
| **E-2** | **Transient capture (audio + live text)** | §3.4 entirely, and any "resume this interview on another device" claim. | Whether an in-flight transcript may be uploaded, how often, and how long the server keeps the draft. Until answered, checkpoint sync is not implemented, not deferred for convenience. |
| **E-3** | **Offline cache** | §2 rule 5 and the offline paragraphs of §3.1, §3.2, §3.3. | Whether a local copy is acceptable *in front of* Mongo (cache) or must be zero. If zero, the desktop must go online-only and the SQLite pilot's role changes. |
| **D-1** | Where the per-run `config`/`setup`/`profile` snapshot belongs (inside `Session`, or dropped) | §3.1 step 1 schema work | A storage-shape choice with a privacy side (it embeds resume/JD text per run), so it is surfaced rather than decided here. |

Not blocked, and not needing an owner: schema additions, the batch-import route, the `hint → assistant` mapping, `SavedJob`, `clientRef`, and the deletion-coverage fix in §6.

---

## 6. One defect found while mapping (fixed in step 2)

`deleteCommercialRecordsForUser` exists in both store backends (`backend/src/store.js:239` file, `:892` Mongo) and its comment says growth and referral data are deleted with the account — **but no route calls it.** The Mongo `deleteUser` (`store.js:848-859`) removes `User`, `Usage`, `SttTicket` and stream-registry claims only. The file backend *does* filter those rows inline in its `deleteUser` (`store.js:200`). Result: after account deletion on Railway, non-financial `CommercialRecord` rows (growth events, referral profile) stayed in the database, and file mode and Mongo mode behaved differently. **Fixed in step 2** by one shared carve-out (`commercialSurvivesDeletion` / `commercialDeletionFilter`) used by both backends and wired into the Mongo `deleteUser`; the financial rows staying is still an owner/policy question (the existing comment ties it to the unapproved retention policy). See `docs/PRIVACY_EXPORT_RETENTION_2027-01-02.md` §3.1.

---

## 7. Not verified in this step

- **Real MongoDB behaviour.** No Mongo instance is reachable here; no schema, index, transaction or TTL claim in this document has been executed. `npm ci` cannot complete with scripts enabled, and no Railway/Atlas spend is authorized.
- **Backfills at realistic volume** (row counts, request counts, timings) are estimates from the constants quoted above, not measurements.
- **Whether production Railway is actually on Mongo today.** Only the code path was read; the deployed environment was not inspected (owner item P1-15).
