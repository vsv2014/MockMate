# Deploying MockMate's hosted backend

This guide covers the hosted Express service and its deployment checks. [Architecture](ARCHITECTURE.md) · [Release process](RELEASE.md)

## Deployment shape

MockMate supports two runtime shapes:

- **Desktop/local BYOK** — Electron can use the local backend and locally stored provider keys.
- **Hosted Managed AI** — the Express backend provides accounts, Mongo-backed state, billing, managed LLM/STT usage and shared APIs. Vercel hosts selected serverless/web endpoints.

- **Hosted BYOK pilot** — explicitly set `MOCKMATE_HOSTED_PROFILE=byok`. The same
  authenticated Mongo-backed Express service supports accounts, sessions, documents
  and existing non-managed routes; AI and voice stay in the desktop/local BYOK
  runtime. Managed model discovery, inference, embeddings, meeting tokens,
  transcription uploads and STT upgrades are disabled before metering or provider
  work. Managed credentials are rejected at startup. Paid partner integrations
  have independent credentials and entitlement gates; leave them and billing
  disabled during a zero-provider-spend pilot. Public web/mobile support for
  local BYOK features still requires separate client acceptance.

Deploy from the repository root on Node.js 24. The Express service imports `api/_lib/` and `shared/` modules, and the root and backend each have a lockfile. These commands match the [Railway configuration](../railway.toml). Nixpacks installs the root dependencies itself (`npm ci`) before the build command; on another host, run that first.

```text
Root Directory:   repository root
Dockerfile Path:  backend/Dockerfile
Build Command:    docker build -f backend/Dockerfile .
Start Command:    node backend/server.js
Liveness Check:   /livez
Readiness Check:  /ready
```

The Nixpacks shape (`Build Command: npm --prefix backend ci`,
`Start Command: npm --prefix backend start`) still works and is documented as a
fallback in [`railway.toml`](../railway.toml), but it does not pin the Node
version, the install procedure or the tree layout, so prefer the Dockerfile.

The image is built from `backend/Dockerfile`, which pins the Node version, the
`npm ci` install procedure and the three-tree layout, so the image for a given
commit is reproducible. The build context must be the repository root because
the service imports `api/_lib/` and `shared/` alongside `backend/`. See
[Deployment and rollback](DEPLOY_ROLLBACK.md) for the full procedure, the
health contract and the rollback runbook.

## Repository deployment and CI map

- **Backend image:** [`backend/Dockerfile`](../backend/Dockerfile) builds the hosted service from the repository root; [`.dockerignore`](../.dockerignore) keeps secrets, local state and `node_modules` out of the image. The packaging contract is checked by `npm run verify:backend-packaging`, which fails when the Dockerfile, `.dockerignore`, `railway.toml` and the backend code disagree.
- **Railway configuration:** [`railway.toml`](../railway.toml) selects the Dockerfile, the start command and the `/livez` healthcheck, with `HOST=0.0.0.0`, hosted mode, one trusted proxy hop, and restart-on-failure retries. The backend package starts with `node server.js`; it does not use PM2. Hosted/public mode requires MongoDB.
- **Health contract:** `/livez` (liveness, independent of the datastore), `/health` (process **and** store) and `/ready` (readiness) are defined in [`backend/src/health.js`](../backend/src/health.js) and asserted by [`backend/src/health.test.js`](../backend/src/health.test.js). The container healthcheck uses `/livez` so a datastore blip cannot restart a healthy process; the deployment readiness gate uses `/ready`.
- **Vercel configuration:** [`vercel.json`](../vercel.json) declares the Vite build and `dist` output, enables Git deployments from `main` only, sets a 30-second limit for `api/*.js`, and rewrites selected endpoints to shared functions. This is repository configuration, not proof that a production deployment is currently live or healthy.
- **GitHub Actions:** [`desktop-ci.yml`](../.github/workflows/desktop-ci.yml) runs Linux/Windows validation and packaged smoke; [`mobile-beta.yml`](../.github/workflows/mobile-beta.yml) checks the private-beta client; release and preview workflows build the Windows channels described in [RELEASE.md](RELEASE.md). Workflow definitions do not prove that all external branch-protection settings or deployment environments are active.
- **Not adopted in this repository:** no Kubernetes manifests/Helm deployment, groundcover configuration, or PM2 process-manager configuration was found. Do not claim any of these is in use without separate deployment evidence. Likewise, Railway/Vercel config alone does not verify live services, and a Dockerfile in the repository does not prove that an image has been built or deployed.

## Required hosted configuration

At minimum, configure:

- `MONGO_URI`
- stable `JWT_SECRET` of at least 32 characters
- `HOST=0.0.0.0`
- `MOCKMATE_HOSTED=1`
- explicit production `CORS_ORIGIN` (include `http://localhost:3002` and `http://127.0.0.1:3002` for installed Electron desktop clients, plus the web app HTTPS origin)
- for the default `managed` profile only, the provider credentials used by Managed AI (the `*_API_KEY` set and per-model overrides are listed in [`.env.example`](../.env.example); how keys map to providers and models is summarized in [README → AI keys: where they go](../README.md#ai-keys-where-they-go))
- `DEEPGRAM_API_KEY` for managed voice (managed profile only)
- for a BYOK pilot, set `MOCKMATE_HOSTED_PROFILE=byok` instead; do not invent placeholder keys. The JWT, Mongo, and origin checks remain mandatory. Missing or invalid profile values default to managed or fail validation, respectively.

These server-side keys power Managed AI for your users only. Never package Mongo credentials or platform provider keys in the desktop application, and never point end users at this file for their own BYOK keys — theirs belong in the app's Settings → API keys. Managed keys must be paid-tier product keys on your own contracts with prepaid caps — never pooled free/consumer keys (terms ban key transfer + limit circumvention; see [Managed SaaS vs BYOK](MANAGED_VS_BYOK.md)).

### Email verification / recovery

For hosted email verification, set `REQUIRE_EMAIL_VERIFICATION=1`, `RESEND_API_KEY` and an HTTPS `VERIFY_URL_BASE`. Set `RESET_FROM` to a sender authorized by Resend for the recipients you intend to reach. Startup checks the key and URL configuration. Verify actual delivery separately. Setting `RESEND_API_KEY` also triggers hosted password-reset configuration checks, including an HTTPS `RESET_URL_BASE`. [Secret rotation](SECRET_ROTATION.md)

Signup has two valid contracts:

- verification disabled → `{ token, user }`
- verification enabled → `verificationRequired: true` with **no session token** until verification/login completes

## Vercel

The Hobby deployment is intentionally kept at **12 Serverless Functions**. Four career/resume URLs are consolidated behind `api/career.js` with `vercel.json` rewrites:

- `/api/ats-score`
- `/api/referral`
- `/api/resume-latex`
- `/api/tailor-resume`

`/api/models` also uses a rewrite to `/api/providers?only=models`. Keep tests and shared code under `api/_lib/` so the automated function-budget check stays at exactly 12 deployable entries.

The standalone Vercel AI proxy denies requests by default. Its exact `MOCKMATE_ALLOW_PUBLIC_API=1` opt-in is for private testing with access controls. Use the authenticated Express backend for hosted Managed AI.

## Managed usage and billing

The backend is authoritative for plan enforcement:

- LLM usage reserves quota before provider work.
- Hosted streaming STT never exposes a Direct Deepgram grant. The authenticated
  `/api/deepgram-token` endpoint now returns a **30-second single-use gateway
  ticket**, consumed over `wss://<host>/api/stt-stream` as a WebSocket
  subprotocol. The backend verifies the ticket, reserves up to 300 seconds,
  caps connection lifetime/16 kHz PCM bytes (including final partial-length
  grants when less than 300 seconds remain), forwards audio to Deepgram, and
  refunds unused time on socket cleanup. Each 300-second segment reconnects
  with a fresh ticket and a new capped reservation.
- Configure the ingress/proxy to pass **WebSocket upgrades** over TLS (WSS) to
  `backend/server.js` and preserve the accepted Origin. Ticket storage follows
  the configured account store: hosted/public mode requires `MONGO_URI`, and
  the Mongo backend stores only the SHA-256 digest in `SttTicket`, then consumes
  it with one atomic `findOneAndDelete`. An HTTP ticket issued by one backend
  instance can therefore be consumed once by another instance sharing the same
  Mongo database; Mongo TTL expiry is cleanup, while the application also checks
  the 30-second expiry at consumption. Sticky routing is not required for ticket
  ownership when all replicas share that Mongo store. The file backend is for
  single-process loopback/development only: although it persists a local JSON
  file, ticket state is held in per-process memory and is not a cross-replica
  registry. The server refuses public binding without Mongo.
- The previous renderer expected direct Deepgram grants. Upgrade the hosted
  Express backend and compatible desktop client together; do not switch just
  one side in the public environment.
- Allow the Electron origin (`http://localhost:3002`) explicitly in
  `CORS_ORIGIN` for the installed desktop renderer, and verify the browser
  WebSocket Origin is accepted. Never set a wildcard production origin.
- Streaming STT now has a durable usage-lease contract for reservation,
  ownership-checked dispatch, refund intents, idempotent settlement and crash
  reconciliation. See [Durable usage leases](USAGE_LEASES.md). The backend runs
  a startup reconciliation pass and a watchdog (`USAGE_LEASE_RECONCILE_MS`,
  default 60000 ms; `0` disables only the periodic pass). Only expired
  undispatched reservations and recorded refund intents are auto-refunded;
  expired dispatched leases are conservatively settled with no refund, because
  provider usage is uncertain. No automatic dispatched-work refund is made.
- Exact provider-reported usage reconciliation, hosted real-Mongo multi-instance
  acceptance, settled-lease retention, and migration of uploaded transcription
  and managed LLM paths remain launch gates for managed billing. A bounded live
  connection or a passing unit test does not close those gates.
- Uploaded transcription server-probes duration and reserves before provider spend, then settles usage.
- Mongo release operations clamp counters at zero.
- Stripe checkout/webhook/portal/reconciliation code is available when Stripe is configured; the signed webhook and authoritative reconciliation path determine entitlement state.

For Stripe deployment, configure the values documented in [backend/.env.example](../backend/.env.example) and validate test-mode checkout → webhook → entitlement → portal → cancellation before enabling production billing.

## Managed text routing

Use server-side credentials and optional ordered provider aliases for Live
(`MOCKMATE_MANAGED_LIVE_PROVIDERS`) and Solo
(`MOCKMATE_MANAGED_SOLO_PROVIDERS`). For example, stage
`groq,gemini_flash_lite` for Live and benchmark before using it for real sessions.
An unset lane uses the existing automatic selection. An explicit lane stays
within its configured aliases and skips unavailable or cooling providers.

Managed text allows two upstream completion calls per HTTP request, including
provider failover, JSON repair and compatibility retries. A Live stream can
switch providers before emitting answer text. Vision and speech have separate
routing and usage paths. BYOK keeps its own credentials and routing.

The authenticated `GET /api/providers` reports the readiness of explicitly
configured Managed lanes as `configured`, `cooling`, or `unavailable`. Settings
shows this status. Ready Room can recheck it without inference, or run a separate
end-to-end Live answer test when the route is configured. The status query uses
the same allowlist and cooldown rules as inference.

For provider comparison, replay the same synthetic behavioral, coding and
system-design questions from the target deployment region. Compare p50 and p95
time to visible text, completion rate, grounded answer quality, and actual
provider cost per completed session. Test 429 and 503 before the first token
and stream interruption after partial text. Use the packaged client to verify
that Ready Room and Live use the same hosted lane. Test screenshots and audio
separately. Check provider data-use terms before replaying any real interview data.

## Trial deployment safety

Keep Atlas and Railway in the same region; use an application database user with
`readWrite` on the named application database, not an Atlas administrator.
Restrict Atlas IP access to verified host egress whenever available. Do not
assume a dynamic/shared outbound address is static; an unrestricted Atlas
allowlist is not production-ready. Use a strong unique secret and
TLS, and review access before real customer data. Do not enable paid plans or
provider keys just to satisfy startup. Never commit any connection string.

Enable Railway **Wait for CI** on the connected main branch, preserve the
repository-root build context, and stage all required variables before deploying.
Use the container checks in `.github/workflows/backend-docker.yml` as a
pre-deployment gate; they test a disposable local database, not the hosted Atlas
cluster. For the BYOK profile, expect authenticated managed routes to return
503 with `managed_ai_disabled` without consuming quota. Verify actual hosted
health, public origin configuration, account and session lifecycle separately.

## Verify a hosted deployment

Run the repository verification first:

```bash
npm ci
npm --prefix backend ci
npm test
npm run smoke:api
npm run build
```

Then verify the host:

```bash
API=https://your-api.example.com
curl -s "$API/health"
curl -s "$API/ready"
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$API/api/interview" -d '{}'
# unauthenticated managed call should return 401
```

Complete signup/login (and email verification when enabled), then verify:

- Authenticated `/api/deepgram-token` returns `gateway: true` and no
  `access_token` in hosted mode. A WebSocket with the ticket is accepted
  once; replay/expiry/foreign-origin requests are rejected.
- An actual 6+ minute Live call segments/reconnects without exceeding the
  reserved usage; test mic and system audio, network loss, Stop during
  provider startup, quota exhaustion, and the 4008/4009 behaviors.
- Simulate a gateway crash and reconcile previously reserved usage before
  claiming provider-billed settlement is exact.
- Managed AI works without local provider keys.
- LLM and STT limits return the expected 402 paths.
- Mobile `/transcribe` succeeds for supported recordings and respects quota.
- Stripe upgrade/downgrade/reconcile works when billing is enabled.
- Desktop and mobile clients can reach the hosted service through HTTPS.

## Client configuration

For a signed desktop build with Hosted Managed AI, set the optional Actions variable `MOCKMATE_API_BASE` to the public HTTPS Express endpoint. Release CI writes it into the desktop package and exposes it to the renderer as `VITE_API_BASE`. Leaving it unset keeps the signed build local/BYOK. Unsigned personal previews are BYOK-only. [Release process](RELEASE.md)

Mobile beta/production uses HTTPS `EXPO_PUBLIC_API_BASE`.

For the public static website, set **one** Vercel build environment variable
`VITE_WEB_AUTH_API_BASE` or `MOCKMATE_WEB_AUTH_API_BASE` to the hosted Express
HTTPS origin, for example `https://api.example.com` (not an API path, query,
userinfo, or fragment). If both are set, their normalized origins must agree.
The Vite build emits only that public origin in
`assets/mockmate-web-auth-config.js`; never put secrets in either variable.
Legacy explicit `window.MOCKMATE_API_BASE` or
`<meta name="mockmate-api-base" content="https://api.example.com">`
settings are also supported and validated. Loopback static pages continue to
use their local account service at port 4000.

The website's static Vercel domain is **not** an auth backend. Without an
explicit valid hosted origin, web login/signup, email verification and password
reset are unavailable and must not submit credentials to Vercel. Configure
the backend's `CORS_ORIGIN` for the actual HTTPS website origin, configure
verification/reset link URLs to the website's `verify.html`/`reset.html`,
rebuild, check that the emitted asset contains only the intended origin, and
exercise signup, verification, sign-in, dashboard, logout and reset with a
disposable hosted account. Web session tokens are tab-local and origin-bound;
users with old unbound tokens or a changed API origin must sign in again.

`/health` answers `200 { ok: true }` only when the process is up **and** the store reports ready; `/ready` additionally reports the store mode (`mongo` vs file) and whether hosted mode is on. The Railway healthcheck path is `/livez` (liveness only — see the health contract above).

## Logging contract

Hosted collectors (Railway) derive log level from the stream: stdout reads as `info`, stderr as `error`. The hosted process therefore keeps **stderr for unrecovered failures only**:

- `info`/`warn` — structured JSON on stdout via `logEvent` in [`api/_lib/traceContext.js`](../api/_lib/traceContext.js); the `level` field carries the true severity (desktop runs deliver the same row over IPC diagnostics). Never call the warn-level console method in hosted trees (`backend/`, `api/`, `shared/`) — `verify-backend-packaging.mjs` and `backend/src/packaging.test.js` fail if one appears.
- `error` — genuine unrecovered failures (`console.error` or `logEvent('error', …)`), e.g. a failed mutation, a webhook handler failure, or the terminal all-providers-failed LLM error. Recoverable events (provider failover that may succeed via the next provider, quota/rate-limit notices) are `warn`, not `error`. Client-caused 4xx outcomes are `warn` as well, and metering failures stay `error` by design (a silently failing meter is a quota-accounting bug).
- Unhandled errors reach the final JSON error handler ([`backend/src/middleware/errorHandler.js`](../backend/src/middleware/errorHandler.js), registered after all routes): 5xx are logged once as structured stderr errors with internals hidden, every response keeps the API's JSON shape, and CORS rejections answer `403` instead of a silent HTML 500.
- Enumeration-proof auth recovery endpoints (resend-verification, forgot-password) keep their uniform `ok:true` response but log failures server-side at `error` level — a datastore outage must never read as success in the logs.
- Library warnings: in hosted mode [`backend/src/consoleRouting.js`](../backend/src/consoleRouting.js) (imported first by `backend/server.js`) reroutes third-party warn calls to structured stdout, and the image sets `NODE_OPTIONS=--no-warnings` paired with a `warning` listener that re-emits process warnings as structured warn events.
- Fatal runtime faults: `uncaughtException`/`unhandledRejection` handlers log one structured error line and exit `1` for the supervisor, instead of a raw stderr stack dump.
- dotenv stays quiet (`quiet: true` + `DOTENV_QUIET=true`); its startup banner is informational and must never reach stderr.

## Docker image and rollback

[`backend/Dockerfile`](../backend/Dockerfile) is the live Railway builder (`railway.toml`: `builder = "DOCKERFILE"`, `dockerfilePath = "backend/Dockerfile"`), built from a **repository-root context** — never `backend/` alone — because the service imports `../../shared/*` and `../api/_lib/apiRoutes.js`, and `api/_lib/core.js` statically imports `openai` from the root install. [`.github/workflows/backend-docker.yml`](../.github/workflows/backend-docker.yml) builds the image and smoke-boots it (`/livez`, `/health`, `/ready`) whenever `backend/`, `shared/`, `api/` or the packaging files change; no image is pushed anywhere. The full adoption, local-run and rollback procedure (redeploy previous commit, or revert `railway.toml` to the documented Nixpacks fallback) lives in [DEPLOY_ROLLBACK.md](DEPLOY_ROLLBACK.md).

## Production evidence gate

Do not call the hosted service production-proven until there is evidence for:

- one clean deployment on the final public head;
- production CORS/JWT/Mongo/provider configuration;
- signup/login/verification/recovery flows;
- managed LLM/STT quota behavior;
- billing lifecycle when enabled;
- packaged desktop connectivity;
- and the release ledger in [`evidence/VALIDATION_STATUS.md`](evidence/VALIDATION_STATUS.md).
