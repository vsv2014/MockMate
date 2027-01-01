# Managed (hosted, paid) AI — End-to-End Verification

Status of the Managed build for selling MockMate as a hosted product.

## What "Managed" is

In Managed mode the **server owns the provider credentials** (OpenAI/Anthropic/Gemini/Groq/Cerebras/OpenRouter + Deepgram), accounts live in MongoDB, and every AI/STT call is **metered against the user's plan** before any provider spend. The client (`src/lib/aiMode.js` → `isManaged()`) routes to the hosted backend over HTTPS + JWT; BYOK stays a separate, key-on-device path.

The public preview is BYOK-only; Managed is the commercial tier. This document records what was verified and what still needs a real host to close.

## Verification performed in this pass

### 1. Managed logic unit tests — 132/132 passing
Run from the backend with the repo's vitest (the full suite is `npm test` on a complete checkout):

| File | Coverage |
| --- | --- |
| `backend/src/middleware/meter.test.js` (17) | `checkCap` fail-closed (503 on DB error), atomic STT lease before grant minting, LLM reservation/release, plan-limit 402 |
| `backend/src/managedSttGateway.test.js` (26) | managed WebSocket policy, single-use ticket issue/consume, quota reconciliation, fail-closed on stalled ticket lookup |
| `backend/src/hostedConfig.test.js` (13) | hosted/email-verification flag parsing, required-config gating (`validateHostedConfig`) |
| `api/_lib/providersRoute.test.js` (1) | authenticated `/api/providers` returns routing |
| `api/_lib/publicProxyGuard.test.js` (7) | public Vercel proxy denied by default |
| `shared/currentModels.test.js` (34) | model lifecycle/discovery allowlist |
| `shared/modelRegistry.test.js` (34) | provider/model selection, priorities, thinking-mode policy |

These are Mongo-free (they mock the store/provider), so they are safe to run anywhere.

### 2. Live HTTP integration (file store, no Mongo)
Booted `backend/server.js` on loopback and exercised the request path:

- `GET /health` → `{"ok":true}`
- `GET /api/providers` without a token → **401** (auth gate enforced)
- `POST /auth/signup` → real JWT + user record
- `GET /api/providers` with token → full managed provider catalog (`allProviders`, `configured` flags)
- `GET /auth/me` → `plan:"free"`, `usage:{llmCalls:0,sttSeconds:0}`, `limits:{llmCalls:40,sttSeconds:1800}` — confirms `PLAN_LIMITS` is live in the server
- `POST /auth/login` → token roundtrip

This proves the route graph, Express 5 wiring, CORS, JWT auth, and plan-limit plumbing load and respond correctly.

## What could NOT be verified in this environment (needs a real host)

The sandbox has **no MongoDB, no provider keys, and Node 22** (backend requires Node ≥24). The genuinely "managed" behaviors are gated behind `process.env.MONGO_URI` + real keys, so they were exercised only at the logic level (unit tests above), not live:

- **Live managed LLM call** (Solo/Live) through server-side keys and per-lane provider aliases (`MOCKMATE_MANAGED_SOLO_PROVIDERS` / `MOCKMATE_MANAGED_LIVE_PROVIDERS`).
- **Managed STT gateway**: ticket issuance (`POST /api/deepgram-token` → `{ gateway: true, gateway_ticket }`, no raw key) and single-use WebSocket consumption at `/api/stt-stream` (ticket as `mockmate-stt` subprotocol).
- **Metering settlement** against MongoDB (reserve → provider spend → release/refund) and the 402 quota path under real load.
- **Stripe billing lifecycle** (checkout → webhook → entitlement → portal → cancellation) — requires `STRIPE_SECRET_KEY` + webhook.

## How to run the full live E2E on your host

`scripts/verify-managed-e2e.mjs` boots the real backend and drives the whole flow
(signup → login → `/api/providers` → managed Solo LLM → STT gateway ticket → WebSocket consume → unauth rejection), using the **real** contracts:

- Solo: `POST /api/interview` with `{ config, transcript, profile, language }` → asserts a non-empty `turn.say` (matches `src/Solo.jsx`).
- STT: `POST /api/deepgram-token` → asserts `gateway_ticket` present and **no** raw `access_token` leaked; the ticket is consumed as the second WebSocket subprotocol (`mockmate-stt`, `<ticket>`) against `/api/stt-stream` with the same listen params the client sends. It then sends real PCM16 audio frames + a `Finalize` control message and requires an upstream response — proving the gateway proxies audio to Deepgram. (Silence frames verify the pipeline; recognizing actual *speech* still needs voiced audio and a live Deepgram key on the staging run.)
- Providers: strictly validates a non-empty configured provider list, resolved `routing.fast`/`routing.strong`, `deepgram: true`, and — when `MOCKMATE_MANAGED_SOLO_PROVIDERS` is pinned — that the managed Solo lane is not `unavailable`.

### Database isolation (important)

The harness creates a real account and spends real quota, so it **never writes to your application database**. It derives a throwaway database `<db>_e2e_<timestamp>` from `MONGO_URI`, points the spawned backend only at that database, verifies the listening server's identity (`/health` service + pid must match the spawned child) before sending it any credential, shuts it down gracefully (`SIGTERM` drain, `SIGKILL` only after the drain window), and drops the e2e database afterwards. Drop safeguards: only a harness-derived database (exact `<db>_e2e_<runId>` name, re-verified against the connected database name) is auto-dropped. Alternatives:

- `MM_E2E_MONGO_URI` — explicit throwaway DB URI (must name an `e2e` database unless `MM_E2E_ALLOW_NON_E2E_DB=1`); never auto-dropped unless `MM_E2E_DROP_DB=1`.
- `MM_E2E_KEEP_DB=1` — keep the e2e database after the run for inspection.

### Exit codes (a partial run can never look like success)

| Code | Meaning |
| --- | --- |
| `0` | every required step passed |
| `1` | a required step failed |
| `2` | incomplete — preflight found missing credentials (hosted mode will not boot without them, so there is nothing to "skip" to), or a required step was skipped. `MM_E2E_ALLOW_SKIP=1` downgrades skips to warnings; do not use it for a pre-sell gate. |

```bash
# Required (preflight exits 2 before starting anything if any are missing):
export MONGO_URI="mongodb+srv://user:pw@cluster.mongodb.net/mockmate"
export OPENAI_API_KEY=sk-...          # or ANTHROPIC_/GEMINI_/GROQ_/...
export DEEPGRAM_API_KEY=...
# optional, to pin managed lanes:
# export MOCKMATE_MANAGED_SOLO_PROVIDERS=gemini_3_flash,openai
# export MOCKMATE_MANAGED_LIVE_PROVIDERS=groq,gemini_flash_lite

node scripts/verify-managed-e2e.mjs
echo "exit code: $?"   # 0 = pass, 1 = fail, 2 = incomplete
```

Required hosted config (see `backend/.env.example` and `docs/DEPLOY_BACKEND.md`):
`MOCKMATE_HOSTED=1`, `JWT_SECRET` (≥32 chars), `MONGO_URI`, explicit `CORS_ORIGIN`,
≥1 LLM key, `DEEPGRAM_API_KEY`. Optional: `STRIPE_*` for billing, `RESEND_API_KEY` + `VERIFY_URL_BASE` for email verification.

## Pre-sell checklist (from `docs/DEPLOY_BACKEND.md`)

- [ ] One clean deploy on the final public head
- [ ] Production CORS / JWT / Mongo / provider config
- [ ] Signup / login / verification / recovery flows
- [ ] Managed LLM + STT quota behavior (run the harness above)
- [ ] Billing lifecycle, if enabled (Stripe test-mode first)
- [ ] Packaged desktop + mobile connectivity over HTTPS
- [ ] `docs/evidence/VALIDATION_STATUS.md` updated

## Notes / gaps to close before selling

- **Node 24**: backend `engines` requires `>=24 <25`; this sandbox ran on 22 (engine warning only, booted fine, but verify on 24).
- **Crash reconciliation**: billing reconciliation after a gateway process crash is an open launch gate in `DEPLOY_BACKEND.md` — the bounded live connection does not by itself settle an outstanding reservation. Confirm before claiming exact settlement.
- **Stripe is stubbed behind env**: no test-mode checkout was exercised here; validate the full billing path on a Staging host before enabling production billing.
- **Desktop CI (`desktop-ci.yml`)**: the zero-advisory failures were pre-existing (6 moderate advisories via `@sentry/*` → `glob`/`minimatch`, kept in place by an old `glob: 14.0.9` override pin). The v1.7.1 `main` moved the pin to `glob 15.0.14` (the exact version main's `verify:platform` contract pins — divergences fail both CI jobs at that step, as this branch briefly demonstrated); this branch merges that `main`, keeps the contract pins (`glob 15.0.14`, dev-side `app-builder-lib` minimatch `11.0.18`), and resolves patched `minimatch 11.0.33` nested under glob for the production tree, with Sentry updated within existing semver ranges. Result: `npm audit --omit=dev --audit-level=low` → **0 vulnerabilities** (root and backend, clean `npm ci`, `verify:platform` passes; the gate audits production deps by design — dev-only chains under electron-builder tooling are outside it). Post-merge local verification: full `npm test` **219 files / 2073 tests passed, 0 failed**; ARCH boundary verification passes; skills packaging (24) and ARCH (13) suites pass. (`verify:composio-sdk` needs the Electron binary download, which CI provides; it could not run in the offline sandbox.) The earlier Windows session-storage timeout did not recur in the latest run (Windows tests + build passed).
