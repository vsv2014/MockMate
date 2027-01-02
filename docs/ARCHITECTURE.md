# MockMate architecture

## 1. System shape

MockMate is desktop-first with a private-beta mobile client. GitHub `main` includes source through merged PR #190 (December 18, 2026); the current shared-contract candidate builds on that source. The December 3 v1.7.0 unsigned Windows preview predates the later recorder, mobile, and provider-lifecycle source changes and does not contain them. [Validation status](evidence/VALIDATION_STATUS.md) · [Roadmap](ROADMAP.md)

- **Desktop:** Electron + React/Vite, with Solo, Live overlay/teleprompter, Resume Studio, Jobs, Documents/RAG, Career and Duo surfaces. The source also has Windows-first local session recording; it is not in the published installer.
- **Local recordings:** the Electron main process manages WebM media and encrypted manifests under `userData/recordings`, using per-account scope keys wrapped by Electron `safeStorage`. This path is separate from History SQLite and has no recorder upload path. It is source-only in the published installer.
- **Local backend:** `server.js` serves the desktop UI and BYOK API, normally at port 3002. The packaged desktop also starts a separate local account service at port 4000. Electron utility processes run both packaged services.
- **Hosted backend:** Express/Mongo for accounts, sessions, documents, billing and managed transcription.
- **Vercel API:** serverless AI/API surface sharing logic from `api/_lib/*`.
- **Mobile:** Expo/React Native private beta using the hosted HTTPS API.

Cross-runtime governance: [ownership map](architecture/OWNERSHIP_MAP.md) · [feature matrix](architecture/FEATURE_MATRIX.md) · [single product core](architecture/SINGLE_PRODUCT_CORE.md) · [centralization procedure](architecture/PLATFORM_CENTRALIZATION.md) · [duplication ledger](architecture/DUPLICATION_LEDGER.md) · [continuation](architecture/CONTINUATION.md).

```mermaid
flowchart LR
  subgraph Desktop["Electron desktop"]
    Main["Main · native capture, windows, and local services"]
    Preload["Preload · IPC"]
    Workspace["React · AuthGate, Kits, Solo and Live"]
    History["History · encrypted SQLite payloads and recovery"]
    Connectors["Connector gateway · OS-protected account credentials"]
    Documents["Approved documents and retrieval index"]
    Evidence["ARCH professional evidence · sources, claims, and outcomes"]
    Recorder["Local recorder · source-only, Windows-first"]
    RecordingMedia["userData/recordings · encrypted WebM + manifest"]
  end
  subgraph Services["API execution"]
    Local["Local Express · BYOK"]
    Account["Local account service · file store / optional Mongo"]
    Hosted["Hosted Express · Managed auth and metering"]
    Serverless["Vercel · shared route adapters"]
    Models["Shared provider selection · text, vision, embeddings"]
    Speech["Managed STT · lease and WebSocket"]
    Policy["ARCH runtime policy and metrics"]
  end
  Providers["Model providers"]
  STT["Deepgram"]
  Remote["GitHub, Drive, Calendar"]
  Mobile["Mobile beta"]

  Main --> Preload --> Workspace
  Main --> History
  Main --> Recorder --> RecordingMedia
  Main --> Connectors --> Remote
  Main --> Account
  Main --> Local
  Workspace --> Local
  Workspace --> Hosted
  Workspace --> Documents
  Connectors -->|"explicitly reviewed import"| Documents
  Documents --> Evidence
  History -->|"approved outcome"| Evidence
  Workspace -->|"BYOK speech"| STT
  Hosted --> Speech --> STT
  Local --> Models
  Hosted --> Models
  Serverless --> Models
  Models --> Providers
  Hosted --> Policy
  Models --> Policy
  Mobile --> Hosted
```

## 2. Desktop runtime

`electron/main.cjs` owns BrowserWindow lifecycle, overlay modes, global shortcuts, capture, content protection, updater behavior and local child-process startup.

Window modes include dashboard/app, overlay, camera-anchored teleprompter and pill. Overlay-specific shortcuts are registered only while overlay/teleprompter modes are active.

Windows/macOS use Electron content protection where supported. This is a partial protection mechanism, not a universal invisibility guarantee; meeting-app share preview must still be verified. Linux does not provide the same protected-overlay guarantee.

The desktop manifest declares Windows x64 NSIS, macOS x64 and arm64 DMG/ZIP, and Linux x64 AppImage targets. Published artifacts and platform acceptance are tracked by their exact build. [Release channels](RELEASE.md) · [Platform evidence](evidence/VALIDATION_STATUS.md)

In the implemented Live capture path, Electron accepts screenshot actions only from the trusted main frame during a visible Live run. Native shortcuts register for that run and release on exit. Each result carries the issuing run and generation. Ending, hiding, changing the account or replacing the renderer invalidates native results that have yet to be published. An unavailable selected display requires another selection. Windows and macOS native verification is pending.

### Interview preparation screens and Kit context

The desktop shell includes Home, Interview Kits, and Ready Room. Interview Kits keep opportunity-specific role/company, resume/JD, preferences, focus notes, and supporting attachments in account-scoped local storage. Attachments belong to one Kit; retrieval requires both the selected document IDs and matching Kit ID. Shared-library retrieval excludes Kit files, and Kit retrieval excludes other Kits and the shared library. Solo drafts and saved session snapshots can be Kit-scoped; Kit edits do not overwrite the shared profile. Ready Room reports local service/provider/test/privacy states separately and does not equate a configured key with a successful provider response. Its browser design preview uses synthetic sample data and disables provider, microphone, and OS-capture tests.

### Session storage and isolation

Desktop History defaults to an account-scoped SQLite worker. The main process wraps the encryption key with Electron safeStorage. Session and turn payloads are encrypted. Indexed metadata includes account scope, IDs and timestamps. The browser and explicit legacy override use scoped localStorage. Import receipts and backup rules are recorded in the storage contract. [SQLite storage](DESKTOP_SQLITE_PILOT.md) · [Session contract](SESSION_CONTRACT_v1.md)

**Device-only stores and their server counterparts (mapped 2027-01-02).** Hosted equivalents exist for accounts, usage, sessions, documents and live companions; the following are device-only today, so a second device or a wiped browser contributes nothing to export or sync:

| Local store | Key / cap | Server counterpart today |
| --- | --- | --- |
| Session history (desktop, web) | `mm-sessions::account` (60 rows / 90 days), SQLite worker (10,000 rows / 512 MiB) | `/sessions` exists but only mobile writes it; desktop rows carry `rehearsal_*`/`solo_*` ids plus `report`/`config`/`setup`/`captureStatus` fields that `models/Session.js` rejects |
| Profile | `peerMockProfile` (scoped) | `PATCH /me` accepts 6 fields only; `targetCompany`, `jobDescription`, `customPrompt`, `interviewType`, `voiceStyle`, `focus`, `resumeBackup` have no route, and `/me/preferences` allowlists two mobile keys |
| Saved jobs | `mm-saved-jobs::account` (500) | none — no model, no route |
| Live checkpoints | `mm-live-checkpoint-v1` (12 h / 60 rows) | `LiveCompanion` rows hold snapshots only; `normalizeTranscript` would drop `role: 'hint'` rows |
| Document index, interview kits, career draft | `mm-docs-index-v1`, kits, `mm-career-draft` | `/documents` holds text and chunks; the local index and kit/draft state are not mirrored |

Proposed server shape — design only, nothing implemented here: a `SavedJob` model plus `/jobs` routes (id, role/company, source, status, notes, kit reference, `updatedAt`, `revision`); a profile route carrying the seven fields `PATCH /me` ignores today while `resumeBackup` stays device-side; desktop rows through `/sessions` after `models/Session.js` accepts client run ids (`rehearsal_*`, `solo_*`) and the `report`/`config`/`setup` snapshot; checkpoints through `LiveCompanion` only if transcript normalization stops dropping `role: 'hint'`. Migration in all four cases is upload-once-then-cache: push the account's local rows on first authenticated run, keep the local copy as a readable cache, and reconcile on `revision` rather than last-write-wins — which also fixes the current situation where a wiped browser means total data loss.

Server-side sync for these stays open on the owner's storage decisions in [the audit](audits/MOCKMATE_ENGINEERING_AUDIT_2027-01-02.md) §U.3 (BYOK keys, transient capture, offline cache); caps also disagree (local 60 sessions/90 days vs hosted 500), so migration needs a stated reconciliation rule rather than a silent first-write-wins.

### Local session recording (source-only in the published installer)

`src/components/LocalRecordingControls.jsx` coordinates the visible consent gate and capture UI; `electron/recording-controller.cjs` owns trusted-frame, account-scope and source authorization; `electron/recording-store.cjs` writes authenticated WebM chunks and encrypted manifests. This media is separate from encrypted History SQLite and is not uploaded by the recorder. Schema-v3 uses a random per-account-scope AES-256-GCM key wrapped by Electron `safeStorage`; hashed scope directories are namespace separation, not encryption. New manifests retain operational metadata and the local user's consent assertion (not verified proof of participant consent). The account-level retention preference offers 7, 30 or 90 days, or keep-until-deleted, and applies only to new recordings. Migrated legacy recordings remain protected until explicit adoption. Playback uses short-lived opaque capabilities; export is cancellable and writes to a user-selected path. Account deletion drains local operations and removes app-managed media and its scope key before the server request. This source is not in v1.7.0 or the published installer. Physical Windows capture acceptance, packaged safeStorage/DPAPI validation, independent security/privacy review, and exact FFmpeg licensing/distribution approval remain open. [Scope and privacy boundary](LOCAL_SESSION_RECORDING.md) · [Release checklist](RELEASE_CHECKLIST.md) · [Validation evidence](evidence/VALIDATION_STATUS.md)

### Structured design rehearsal (source-only after December 3 preview)

`src/DesignRehearsal.jsx` uses the selected Interview Kit and account-scoped History adapter. `shared/rehearsal/scenarios.js` defines versioned scenarios and `shared/rehearsal/engine.js` defines transitions, validated evidence and scorecards. `api/_lib/rehearsal.js` handles provider-backed grading through the existing route/metering boundaries. Original, revised and changed-requirement grades have distinct purposes; candidate-visible clarifications must not be mixed with assessor-only assumptions. Drafts, retry, history and export use existing persistence. [Merged PR #185](https://github.com/vsv2014/MockMate/pull/185) · [Exact-head CI](https://github.com/vsv2014/MockMate/actions/runs/49581152280).

CI is not a real-model quality benchmark or device acceptance result. Remaining lifecycle, timeout, provider-attempt and partial-grade recovery checks belong to the roadmap.

## 3. Live interview pipeline

```text
system/mic audio
→ Deepgram STT
→ question stabilization/classification
→ selected-document hybrid RAG
→ managed/BYOK LLM route
→ hint layers / teleprompter delivery
→ privacy-safe metrics
```

Turn-1 system-audio handling, duplicate suppression, corrections, answer-now behavior and bounded generation are implemented in shared/live modules. Audio-track `ended` recovery and safer reconnect/stream termination are implemented and regression-tested. Unexpected renderer termination can preserve a bounded 12-hour **read-only** account-scoped view of recent questions and AI suggestions; no audio/LLM/STT session resumes automatically.

### STT quota model

Managed Live STT uses an **authenticated WebSocket gateway hosted by the Express backend**, never a browser-reusable Deepgram project key or an unbounded JWT grant. The authenticated /api/deepgram-token response issues a random, 30-second, single-use ticket. The client supplies it as the second WebSocket subprotocol on wss://<host>/api/stt-stream. The backend accepts only a fixed Deepgram host, validates model/PCM parameters, atomically reserves up to 300 seconds of a user's allowance, and enforces **both** 300 seconds wall time and 9.6 MiB of 16 kHz/16-bit mono PCM per connection. The upstream Deepgram socket is owned by the backend, so a client's expired provider credential cannot bypass the budget. Every reconnect requires a fresh ticket and capped reservation. When less than 300 seconds remain in the user's quota, the gateway atomically reserves that shorter remainder and caps the connection accordingly. Error 4008 indicates exhausted quota; 4009 is normal segment rollover/reconnect.

The gateway refunds unused reserved time using observed server-side PCM and connected duration. It is conservative rather than claiming exact Deepgram provider invoice reconciliation. Durable usage leases persist reservation, dispatch and settlement ownership so crash reconciliation can finish a pending refund once; authoritative provider-invoice reconciliation remains an external acceptance gate. In hosted/public mode, configuration requires `MONGO_URI`; gateway tickets are stored as SHA-256 digests in the shared Mongo account store and atomically consumed, so an HTTP ticket issued by one backend instance can be accepted once by another instance using that database. Mongo TTL expiry is cleanup, not the authorization check; consumption also validates the 30-second expiry. Durable stream claims use the Mongo primary clock for acquisition, heartbeat and bounded reconciliation. Account deletion removes the user's claims. The gateway re-reads the account and heartbeats the owned claim before provider construction and again after construction/before activation or audio forwarding; active-stream heartbeats perform the same revalidation. A missing account closes with **4001**, while a missing/expired claim closes with **1013**, and cleanup/provider close/refund are settled once. Immediate hosted push delivery and provider-invoice reconciliation are not claimed. The local file store is single-process and must not be treated as a shared multi-instance ticket registry. The deployment must support WebSocket upgrades and reverse-proxy wss:// with correct Origin forwarding. Deploy the managed backend and renderer **together** for this protocol change; earlier renderer versions expect direct grants.

The local BYOK path still connects directly to Deepgram using the user's local credentials and consumes no MockMate-managed STT allowance.

Managed upload transcription parses supported audio duration server-side, reserves quota before Deepgram processing, then settles/reconciles the reservation against provider duration. Client-supplied duration is not trusted for billing.

## 4. Documents / RAG

Selected résumé/JD/notes and approved imports are parsed, chunked and embedded. Native connector browsing and sync run outside inference. Import preview binds the source identity and content digest. Imported material requires a separate retrieval selection. [Connector contract](TRACK_B_CONNECTED_ACCOUNTS_OAUTH.md) Persistent vectors in `mm-docs-index-v1` are tied to document signature, vector dimensions and exact `provider:model` embedding identity.

Delete/replace invalidates in-flight generations so stale async embedding work cannot resurrect removed document content. In-memory embedding work is also invalidated on account switches; stale retrieval/auth responses are rejected when a user logs out or switches. Local persistence is account-scoped and bounded by a byte budget. Malformed session/document JSON is backed up within the same account before it can be overwritten; a backup write failure prevents destructive replacement.

## 5. API topology

Two execution shapes share common logic:

- **Express:** auth, `/me`, sessions, documents, uploads/transcribe, billing, metering and `/api/*` mounted behind middleware. Account data is exported through `GET /me/export` (manifest) and `GET /me/export/{sessions,documents,companion,commercial,usage}`; every section is owner-scoped, cursor-paged (`before` for time-ordered rows, `skip` for ledger rows) and `Cache-Control: no-store`. On a file-store deployment the hosted sections answer `export_store_unavailable` instead of pretending, and the manifest names the device-only stores so an export is never mistaken for the whole account. The client merges both halves in `src/lib/accountExport.js`.
- **Vercel:** top-level `api/*.js` Serverless Functions backed by `api/_lib/*`.

For the Hobby plan, the deployed Vercel surface is intentionally kept at **12 Serverless Functions**. Four career endpoints (`/api/ats-score`, `/api/referral`, `/api/resume-latex`, `/api/tailor-resume`) are rewritten to one consolidated `api/career.js` function while preserving their external URLs.

`vercel.json` also rewrites `/api/models` through the providers route. Adding new top-level `api/*.js` files must include a function-count review.

## 6. Authentication and hosted accounts

Hosted auth supports signup/login/logout, account deletion and optional email verification.

Signup has two valid outcomes:

- immediate `{ token, user }` when verification is disabled;
- a verification-required response when `REQUIRE_EMAIL_VERIFICATION=1`, followed by verification/login.

Hosted verification configuration fails closed if required mail settings are incomplete.

Desktop tokens are persisted through the Electron auth bridge; mobile tokens use OS-protected secure storage. A change of authenticated identity remounts account-owned desktop React state. Saved job bookmarks/statuses/notes and Resume Studio drafts are account-scoped using schema v4. Legacy installation-global values are migrated to the first authenticated account when an account-scoped value does not already exist; the original owner of such global values cannot be reconstructed without a real migration check.

## 7. Billing / metering

The backend is authoritative for plan limits. LLM-cost routes are guarded before provider spend. Managed model policy, request-size weighting, atomic reservations and release/reconciliation live in `backend/src/middleware/meter.js`, `backend/src/plans.js` and store implementations.

Mongo and file stores both clamp usage releases at zero. Stripe checkout/webhook/portal/reconcile code exists, while production Stripe configuration remains a deployment-validation item.

## 8. ARCH runtime intelligence

ARCH is a declarative policy/runtime layer built around `arch/mockmate.abl.json`. The runtime policy works with bounded, process-local performance metadata. The separate account-scoped professional model already keeps reviewed sources, evidence quotes, claims, conflicting or stale states, and user-approved outcomes. [Professional model](PROFESSIONAL_MODEL.md)

Implemented today:

- validated ABL capabilities and lane routing;
- operation-scoped latency metrics;
- adaptive `balanced → fast` lane promotion for the affected operation only;
- transcription fallback execution with retries/timeouts/circuit behavior;
- bounded performance snapshots.

Not all LLM/vision/embedding execution goes through the same ARCH fallback executor yet. Performance state remains process-local and is not a hosted cross-instance learning system.

## 9. Product Intelligence

Product Intelligence is **local/runtime adaptive telemetry**, not hosted closed-loop analytics.

Renderer interactions are reduced to structural, redacted events in an account-scoped bounded local store (`mm-product-intel-v2`, 600 events), shown in the Settings **Product insights** panel. Resumes, transcripts, prompts, answers, screenshots, audio, API keys and passwords are excluded by contract and sanitization.

- **Rage-click targets** use only `data-pi-target`, a clean `id`, or a coarse `section:role` descriptor (`data-pi-section` on the app shell). Visible text, `aria-label` and `title` are never read, because they can contain a document name, a question, a session label or the account name. The pre-1.6.3 store (`mm-product-intel-v1`), which could hold label-derived targets, is deleted on first use.
- **Usage breadcrumbs** reach the diagnostics log, and so exported log bundles, only while the user's opt-in is on (default off). Before 1.6.3 they were always forwarded.

The backend PI store is currently dormant with no production bridge. Any future hosted PI path requires an explicit opt-in/privacy design.

## 10. Mobile architecture

The Expo/React Native client currently supports:

- hosted auth and secure token persistence;
- Prepare / History / Companion / Account;
- selected hosted text documents;
- text mock / Answer Assist sessions;
- microphone recording with explicit consent/state;
- authenticated `/transcribe` upload flow;
- synced session/history/account usage contracts.

The repository contains a hosted PDF/DOCX upload path and an authenticated HTTPS companion relay to desktop Live that stores only the latest allowlisted question/hint snapshot. Store distribution, physical-device upload/extraction and companion round trips, interruption recovery, and same-device capture claims still need verification. Desktop Duo remains a separate LiveKit flow. [Mobile beta](MOBILE_BETA.md)

## 11. Security boundaries

- Platform/provider secrets remain server-side for Managed AI.
- BYOK credentials remain device-local where selected.
- RAG persistence is account-scoped.
- Product Intelligence and diagnostics prohibit content-like/private fields.
- Hosted API configuration fails closed on invalid public URLs/security prerequisites.
- Account deletion purges commercial ledger rows in both store backends through one shared carve-out (`commercialSurvivesDeletion` in `backend/src/store.js`); only the financial kinds (`revenue`, `commission`, `refund`, `credit_purchase`, `subscription`) survive a deletion, pseudonymised, pending the owner's retention decision. Before this, Mongo deletions left growth and referral rows behind while file mode removed them.
- Hosted `Session`, `Document` and `User.resume` content has **no expiry rule in code** — no TTL, no sweep. Retention is enforced only where data is ephemeral by design: companion rows and STT tickets (TTL indexes), local drafts/checkpoints (dropped on read), local recordings (days-mode sweep). Publishing a period for hosted content is an owner and counsel decision (audit §U.3), so the export manifest states the absence instead of implying a policy.
- Vercel public API remains default-deny unless explicitly enabled.

## 12. Release/validation boundaries

Release validation covers the exact shipping build. Windows and macOS require device smoke tests, signed install and update, rollback and account continuity. Connector releases require real keyring and provider-account acceptance. Managed AI requires deployed WSS, Mongo and Deepgram settlement tests. [Release checklist](RELEASE_CHECKLIST.md) · [Validation status](evidence/VALIDATION_STATUS.md)

## 13. Code ownership

| Change | Start here | Boundary to preserve |
|---|---|---|
| Workspace, Settings and saved sessions | `src/App.jsx`, `src/Dashboard.jsx`, `src/journey`, `src/settings`, `src/sessions` | The account-keyed shell owns navigation and session lifetimes. Home and History share the same mounted History controller. `src/history.js` remains the renderer's storage adapter. |
| Live and Solo | `src/live/LiveSetup.jsx`, `src/LiveCompanion.jsx`, `src/live/LiveSessionController.js`, `src/Solo.jsx` | Live setup owns its form. LiveCompanion owns run activation, audio, hint cancellation and preservation. Solo owns its practice loop. Both use the existing document, interview config and feedback modules. |
| Native windows, services and capture | `electron/main.cjs`, `electron/window-mode.cjs`, `electron/local-service-probe.cjs`, `electron/service-lifecycle.cjs`, `electron/preload.cjs` | Main owns native window, capture and process lifetimes. Preload exposes a sandboxed IPC contract. The probe module owns loopback checks. |
| Local session recording | `src/components/LocalRecordingControls.jsx`, `src/sessions/LocalRecordingsLibrary.jsx`, `electron/recording-controller.cjs`, `electron/recording-store.cjs`, `electron/recording-export.cjs`, `electron/recording-authorization.cjs` | Source-only Windows-first capture; media has no upload path and is encrypted at rest with per-scope keys wrapped by OS secure storage. Consent is a local-user assertion, not verified participant proof. Retention, account deletion, playback capabilities and exports are scope-bound; physical and independent review gates remain open. |
| Sources, credentials and documents | `src/ConnectedSources.jsx`, `src/lib/connectedSources.js`, `src/lib/connectorSync.js`, `electron/connector-gateway.cjs`, `src/lib/docs.js` | Electron owns connector credentials and approved fetches. The account-scoped renderer owns document persistence and indexing. The local candidate shares delivery between manual and background sync, with acknowledgement after persistence. |
| Model requests | `server.js`, `api/_lib/apiRoutes.js`, `api/_handler.js`, `api/_lib/routePolicy.js`, `api/_lib/core.js`, `api/_lib/interview.js` | Route policy is shared by Express and serverless adapters. Their request guards and metering remain at the corresponding entry points. |
| Hosted account and usage | `backend/server.js`, `backend/src/` | Express applies hosted auth, metering and storage rules. Preserve quota reservation, cancellation and settlement together. |
| Cross-runtime rules and ARCH | `shared/`, `arch/mockmate.abl.json`, `backend/src/arch.js` | Put an existing cross-runtime contract in its common owner. The ARCH runtime evaluates the policy and records metrics. See the [ownership map](architecture/OWNERSHIP_MAP.md) for decision rights and the [duplication ledger](architecture/DUPLICATION_LEDGER.md) for the separate new-copy budget. |
| Mobile | `mobile/App.tsx`, `mobile/src/api.ts`, `mobile/src/domain/`, `mobile/metro.config.js` | Expo uses the hosted HTTPS contract and owns its own native state and verification. Metro explicitly watches the repository's runtime-neutral `shared/` contracts; static typechecks do not replace Android/iOS exports. |

Behavior tests sit with their code. `tests/` holds cross-layer fixtures, `scripts/` holds runnable build and packaging checks, and `evals/` holds evaluation harnesses. Desktop CI covers Linux and Windows packaging checks. Mobile's path-filtered CI covers typechecking and domain tests, so an API-only change that affects mobile needs a check of its caller contract. [Desktop CI](../.github/workflows/desktop-ci.yml) · [Mobile CI](../.github/workflows/mobile-beta.yml)

The maintenance sequence and verification for local refactors are recorded with the PR review order.

## 14. Generated repository facts

The table below is generated from the repository itself by `scripts/generate-docs-facts.mjs`: the architecture totals come from the same checker `npm run verify:architecture` runs, and the per-area counts use that checker's configured scan roots, so there is a single source of truth. Run `npm run docs:generate` after any structural change — added or removed areas, modules, contracts, exceptions, or skills — and commit the result. CI enforces this with `npm run verify:docs`: if the generated facts in this file, `README.md`, or `skills/README.md` drift from the code, the check fails and names the stale files. Prose outside the markers remains hand-written and review-owned; only the facts are generated.

<!-- BEGIN GENERATED: repo-facts -->
_Generated by `scripts/generate-docs-facts.mjs` — do not edit between markers. Run `npm run docs:generate` after structural changes; CI (`verify:docs`) fails on drift._

| Fact | Value |
| --- | --- |
| Architecture-scanned modules | 366 |
| Canonical contracts adopted | 9 |
| Owned privileged exceptions in use | 8 |
| Modules in `src/` | 119 |
| Modules in `mobile/` | 16 |
| Modules in `shared/` | 53 |
| Modules in `electron/` | 22 |
| Modules in `backend/` | 62 |
| Modules in `api/` | 29 |
| Modules in `scripts/` | 62 |
| Root entry modules | 3 (`server.js`, `server-entry.cjs`, `vite.config.js`) |
| Test/spec files in scan roots | 306 |
| Public skills | 9 |
<!-- END GENERATED: repo-facts -->
