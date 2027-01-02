# MockMate — Independent Engineering, Architecture, Migration and Commercial Readiness Audit

- **Date:** 2027-01-02 (UTC)
- **Branch audited:** `arena/73f89c51-mockmate`, based on `main` commit `212f0fcfecf412532d8bd3678baa8bb76b9b5601` (merge of PR #231)
- **Scope:** audit and planning only. No product code, configuration, deployment, payment, or infrastructure was changed. No provider, payment, or paid service was called.
- **Method:** static review of the repository, local execution of the free verification suites, read-only GETs against the public website and the Railway `/health` endpoint, GitHub state via `gh`, and primary-source checks of hosting terms.

Evidence labels used throughout:

- **[V]** Verified by me in this session (command run, file read, or live GET).
- **[M]** Measured offline by an existing repository harness (no provider call).
- **[C]** From the repository's own documentation or PR text, not independently re-run.
- **[E]** Estimate or arithmetic from stated assumptions.
- **[U]** Unverified. Needs owner or external access.

---

## 0. What changed since the brief was written (reconciled state)

| Item | State on 2027-01-02 | Label |
| --- | --- | --- |
| PR #229 (commercial core, launch pricing catalog) | Open, from `arena/b4b03e85-mockmate`, CI green on its head | [V] via `gh` |
| PR #230 (hosted BYOK, Mongo CI) | Merged 03:50Z | [V] via `gh` |
| PR #231 (account deletion serialization) | Merged 04:12Z | [V] via `gh` |
| Issue #227 (backlog consolidation) | Open | [V] via `gh` |
| Backend `GET /health` on Railway | `200 {"ok":true,"service":"mockmate-backend"}` | [V] live GET |
| Backend `/livez`, `/ready` | Live retry succeeded: `/livez` → `{"ok":true,"service":"mockmate-backend"}`; `/ready` → `{"ok":true,"store":"mongo","hosted":true}` (2027-01-02) | [V] |
| Website `mock-mate-theta-nine.vercel.app` | Responds; pricing page says no live payment is configured and no paid customers are claimed | [V] live GET |
| Website web-auth origin | Live bundle `assets/mockmate-web-auth-config.js` contains `window.MOCKMATE_WEB_AUTH_API_BASE = ""` — **web login, signup, verification and reset are disabled on the public site** | [V] live GET |
| Website pricing | Public page quotes Pro at **$8–12/month**; the brief's hypotheses are **₹200 / ₹1,000 / ₹2,000** | [V] |

Corrected framing: the brief describes the website as an account-capable surface that will be migrated. Today it is a static marketing and download site. Accounts exist only through the desktop app and the mobile app, which talk to the Railway API.

---

## A. Executive verdict

**Is the current architecture appropriate for the current scale, business objective and product maturity?**

**No, not as built. The architecture is directionally right but heavily over-built for a product with zero paying customers, and it has a small number of concrete blockers.**

- The *shape* is correct: one Express modular monolith, one MongoDB, one hosted API, and a BYOK desktop/mobile client. Microservices, Kafka, Redis or a second database would be wrong here, and the repository does not use them.
- The *volume* is wrong. About 103,600 lines of JS/TS/CJS (including tests) across `src`, `electron`, `shared`, `api`, `backend`, `mobile`, `evals` and `scripts`, 352 architecture-gated modules, 9 "canonical contracts", 8 privileged exceptions, ARCH/ABL policy machinery, and a partner-pilot layer for six vendors that have no accepted contract. That is far more surface than a pre-revenue team can operate.
- Three separate server entry points and route surfaces exist (local desktop server, hosted backend, and Vercel serverless functions). The Vercel surface is disabled by default (the guard returns 403 unless `MOCKMATE_ALLOW_PUBLIC_API=1`), but `vercel.json` still has live rewrites. A live GET to `/api/providers` could not be completed (fetch error, no status code), so the production 403 is inferred from code, not observed.
- The product is not yet a sellable system. The blockers are not scale problems. They are: a payment-integrity gap on account deletion (Razorpay subscriptions keep billing), an unbounded Pro entitlement against a ₹1,000 price, no backups on the free database tier, no revocable sessions, and a backend whose own package manifest does not boot.

The test suite is healthy locally (2,749 tests pass), and the CI gates (architecture boundaries, duplication budget, docs sync, public boundary) are real. Those are genuine strengths. They also make the size of the codebase more expensive to carry.

**Recommendation:** freeze feature expansion, fix the P0/P1 list in §F, collapse the three API surfaces to one, simplify the ARCH routing to a single model, and sell a BYOK, time-limited, manually-fulfilled first pass before turning on managed AI spend.

---

## B. Evidence-based scorecard

Scores are 0–10 (10 = production-grade for a paid product at this stage). Confidence reflects how much of the area I could verify directly.

| Area | Score | Justification | Confidence |
| --- | --- | --- | --- |
| System architecture | **4** | Correct modular-monolith choice, but three server surfaces, duplicated route wiring, and 352 modules for a product with no revenue. | High |
| Design principles (SOLID/DRY/KISS/YAGNI, boundaries) | **5** | Boundaries are enforced by `verify:architecture` and `verify:duplication`, both pass. But YAGNI is violated repeatedly (partner pilots, ARCH/ABL, dead Vercel API, unused contracts) and several modules are 1,000–2,600 lines. | High |
| Code maintainability | **4** | `src/LiveCompanion.jsx` 2,668 lines; `electron/main.cjs` 2,210; `api/_lib/core.js` 2,050; `mobile/App.tsx` 685 as a single file; docs test counts drift (2,031 / 2,122 / 2,749 across docs). | High |
| Backend and database | **6** | Good atomic primitives: unique indexes for credit purchases and usage leases, `findOneAndUpdate` with predicates for reset/verify tokens, transactional deletion. Weak: non-atomic cross-system deletion, no backups, optional revision checks, process-local state. | Medium–High |
| Security and privacy | **5** | Strong: Electron `contextIsolation`/`sandbox`, Razorpay HMAC with timing-safe compare and re-read of entities, ownership scoping on every session/document query, fail-closed hosted config. Weak: 7-day JWT with unbounded refresh and no-op logout, JWT in a redirect URL, plaintext resume and transcript storage, a tracked credential-bearing data file. | High |
| AI architecture | **4** | Offline measurement shows the ARCH routing lane uses **47% more prompt characters** than the single-model baseline, with quality unmeasured. Circuit breakers and latency maps are process-local. No per-call cost accounting. | High (for the measured parts) |
| Desktop, web and mobile experience | **4** | Desktop hardening is good. Public website cannot sign users in. Mobile has no offline store despite "offline-safe history" claims. UI not exercised in a browser or on devices here. | Low |
| Performance | **3** | No load test exists in the repo or in evidence. Every authenticated request performs a Mongo user lookup. | Medium |
| Scalability | **3** | Single-instance assumptions: in-memory rate limiters (`backend/server.js:127-129`), process-local breakers (`backend/src/arch.js:11,18`), per-instance lease reconciliation. Safe at one replica only. | High |
| Infrastructure efficiency | **4** | ₹0 is possible, but: Vercel Hobby terms bar commercial use; Railway Free sleeps idle services; Atlas free tier has no default backups; three API surfaces are maintained. | Medium |
| Testing and CI/CD | **6** | 298 test files / 2,774 tests run locally (2,749 pass, 25 skip). Four architecture gates pass. CI boots a real Mongo replica set for hosted deletion. But the real-Mongo integration suite did not run locally, the sandbox is Node 22 against a Node 24 requirement, and there is no browser or device E2E. | High |
| Commercial readiness | **2** | No live payment configured (per the website and code). No paying customer. Currency unresolved (USD on the site, INR in the brief). Deleted accounts can keep paying. Pro grants effectively unlimited managed AI. | High |

**Overall:** 4.3 / 10 as a paid product today. The foundation is credible; the product and operating model are not yet ready to charge money.

---

## C. Architecture diagrams

### C1. Actual architecture today

```mermaid
flowchart LR
  subgraph Clients
    WEB[Website visitors<br/>browser]
    DESK[Electron desktop app]
    MOB[Expo mobile app]
  end

  subgraph Vercel["Vercel (static site)"]
    SITE[Vite build + public/*.html<br/>vercel.json]
    VAPI["api/*.js serverless<br/>403 unless MOCKMATE_ALLOW_PUBLIC_API=1"]
  end

  subgraph Local["Desktop-local"]
    LSRV["server.js 127.0.0.1:3002<br/>UI + /api (BYOK)"]
  end

  subgraph Railway["Railway (Dockerfile)"]
    API["backend/server.js<br/>Express 5 modular monolith<br/>auth, sessions, billing, partners, STT gateway"]
  end

  MONGO[(MongoDB Atlas<br/>tier unverified)]
  LLM[LLM providers<br/>managed mode only]
  DG[Deepgram STT]
  RZP[Razorpay API + webhooks]
  STR[Stripe API + webhooks]
  CMP[Composio Drive connector]
  PART[AgentCall / SproutsData /<br/>Reactive Resume / institutional]

  WEB --> SITE
  WEB -. "web auth origin = \"\"<br/>login/signup disabled" .-> API
  DESK -->|BYOK| LSRV
  DESK -->|hosted, VITE_API_BASE| API
  MOB -->|EXPO_PUBLIC_API_BASE| API
  SITE -. rewrites /api/* .-> VAPI
  API --> MONGO
  API --> LLM
  API --> DG
  API <--> RZP
  API <--> STR
  API --> CMP
  API --> PART
  GH[GitHub Actions] -->|signed/unsigned releases| DESK
  GH -->|backend image check| API
```

### C2. Recommended target architecture before the first paying customer

```mermaid
flowchart LR
  subgraph Clients
    WEB2[Website visitors]
    DESK2[Desktop app<br/>BYOK default]
    MOB2[Mobile app<br/>BYOK default]
  end

  SITE2["Static website<br/>one host, documented terms<br/>security headers + CSP"]

  subgraph API2["One API origin (Railway, 1 replica, always-on)"]
    CORE["Express modular monolith<br/>one route surface: backend/server.js<br/>api/_lib kept as library only"]
    JOBS["Scheduled jobs in-process<br/>usage reconcile, deletion sweep"]
  end

  MDB[(MongoDB Atlas<br/>paid backup or scheduled dump<br/>PITR if revenue justifies)]
  OBS["Error tracking + structured logs<br/>(Sentry free tier)"]
  RZP2[Razorpay: one-time pass<br/>verified webhook, server-priced]

  WEB2 --> SITE2
  WEB2 -->|single auth origin, CORS allowlist| CORE
  DESK2 -->|BYOK: local only| DESK2
  DESK2 -->|hosted account + sync| CORE
  MOB2 --> CORE
  SITE2 -->|checkout starts server-side| CORE
  CORE --> MDB
  CORE --> OBS
  RZP2 -->|signed webhook| CORE
  CORE -. managed AI only behind metered cap .-> LLM2[LLM providers]
```

Key differences: one API surface instead of three, one auth origin that the website actually uses, managed AI behind a cost cap, payments reconciled by webhook to server-owned entitlements, and explicit backups and error tracking.

---

## D. Findings

Severity: **P0** = data loss, security or payment-integrity blocker; **P1** = first-customer requirement; **P2** = reliability or growth; **P3** = optional. "External access" = needs an owner or third-party account action, Railway/Vercel/Atlas/Razorpay dashboard, or a provider key.

### D1. Payments, commercial and billing

**F-01 — P0 — Deleting an account does not cancel Razorpay subscriptions (payment integrity).** [V]
- Evidence: `backend/src/routes/me.js:68` calls `cancelUserSubscriptions(user)`. That function (`backend/src/routes/billing.js:46-58`) only looks at `user.stripeCustomerId` and calls Stripe. Nothing cancels a Razorpay subscription on deletion. The only Razorpay cancel is the user-initiated `POST /billing/razorpay/subscription/cancel` (`backend/src/routes/razorpay.js:245`). After deletion, `syncSubscription` returns `subscription_owner_missing` (`razorpay.js:84`), so the charge continues with no owner to deliver the service to.
- User impact: a customer who deletes their account may keep being charged (inference: no Razorpay cancel call on this path; confirm in Razorpay test mode per P1-12). This is a consumer-protection and chargeback risk and a direct trust failure.
- Proposed fix: extend deletion to cancel every active Razorpay subscription (by `providerEventId`) before deleting data, and fail the deletion closed if the cancel call fails. Record the cancellation as a commercial event.
- Acceptance criteria: (1) a deletion with an active Razorpay subscription calls `POST /subscriptions/{id}/cancel`; (2) a provider failure returns an error and keeps the account; (3) a test covers the active, already-cancelled and missing-subscription cases.
- External access: Razorpay **test-mode** keys and a test subscription are needed to prove the real behavior. Mocked tests alone are not acceptance.

**F-02 — P1 — Pro entitlement is effectively unlimited against a ₹1,000 price.** [V][E]
- Evidence (corrected 2027-01-02): the enforced values live in `shared/commercial/catalog.js`, which `backend/src/plans.js` imports. Pro is `llmCalls: 2000`, `sttSeconds: 54000` (900 min per month), priced at ₹2,000/month. The original text cited an older `plans.js:7` value of 100000 calls and 500 h; that value is no longer in the code. Settlement recording passes `aiCostMinor: null` (`razorpay.js:54,107`; `billing.js:220,247`), so AI cost is not metered into revenue.
- Arithmetic (catalog: ₹2,000/month Pro, corrected 2027-01-02):
  - LLM: ₹2,000 ÷ 2,000 calls = **₹1.00 per call** break-even at the quota ceiling.
  - STT: ₹2,000 ÷ 900 min = **₹2.22 per minute** break-even.
- Interpretation: any realistic per-call model cost above ₹1.00 per call means a customer who uses the quota ceiling is loss-making. The repo has no measured per-call cost, so this cannot be resolved from the repo. Owner must supply real provider prices and measured tokens per call.
- Proposed fix: before any paid managed plan, set a cost-derived cap (or use credits/passes with a hard ceiling), and make the entitlement reference a measured unit cost.
- Acceptance: an entitlement table in the docs that states the cap, the measured cost per unit, and the margin at the cap; a test that a Pro user cannot exceed the cap.

**F-03 — P1 — Currency and price are unresolved across sources.** [V]
- The brief: ₹200 / ₹1,000 / ₹2,000. The public site and `docs/COMMERCIAL_PRICING.md:22,42` quote **USD $8–12/month**. `backend/.env.example:62` shows INR packs (`amountMinor: 4990`, `currency: inr`) while its Stripe example is USD. Nothing in code links a price to a tier.
- Impact: a customer can be shown one price and charged another, and the checkout code cannot express the intended tier.
- Fix: owner decision (see §H). Then make the public price, the Razorpay plan/pack, and the entitlement the same single source of truth.
- External access: owner decision; Razorpay plan creation in the dashboard.

**F-04 — P1 — Paid orders with no matching user are captured but never entitled.** [V]
- Evidence: `backend/src/routes/razorpay.js:41-57` — `activateOrder` records settlement and returns `activated:false` when the user cannot be found; no credits are applied and no refund or alert path exists.
- Impact: money retained without a service; support burden; silent loss if nothing monitors the `reason` field.
- Fix: route unattributed payments to a reconciliation record with an alert, and a documented manual refund procedure. Add a daily reconciliation report of captured versus entitled payments.

**F-05 — P1 — Website is a sales surface on a non-commercial host.** [V][C]
- Evidence: `vercel.json` has no plan declaration; the site hosts pricing, an "upgrade" flow, and a `src/auth/api.js` checkout call path. Vercel's Terms of Service, Section 4: "You shall only use the Services under a Hobby plan for your personal or non-commercial use" and Vercel may disable a Hobby deployment "with or without notice" ([Vercel Terms](https://vercel.com/legal/terms)). Vercel's own help text (as quoted in third-party summaries) names taking payments and advertising a sale as commercial. Treat this as a policy question to put to Vercel support in writing, not a settled answer.
- Impact: the public site could be paused at the moment of first sale.
- Fix: ask Vercel support before the first payment; otherwise move to a plan that permits commercial use (see §E).

**F-06 — P1 — Razorpay has no verified test-mode evidence in this repo.** [U]
- The webhook handling is well built (see §D4). But `docs/evidence/VALIDATION_STATUS.md` records "real hosted/provider/OAuth tests … remain open", and no Razorpay test transaction is recorded.
- Fix and acceptance: in Razorpay test mode, run one order, one subscription charge, one refund, and one cancel, and record the webhook deliveries and DB outcome. External access: owner test keys.

### D2. Identity, sessions and account lifecycle

**F-07 — P1 — JWTs are long-lived, refresh indefinitely, and logout does not revoke.** [V]
- Evidence: `backend/src/middleware/auth.js:33` signs with `expiresIn: '7d'`. `backend/src/routes/auth.js:181` — `logout` returns `{ok:true}` and revokes nothing. `auth.js:183` — `refresh` requires the current token to be valid and issues a new 7-day token, so a stolen token can be extended without limit. Only password reset increments `tokenVersion`.
- Impact: a stolen token on a lost device stays valid for up to 7 days per refresh, and indefinitely while in use. Sign-out is cosmetic.
- Proposed fix: short access token (for example 15 minutes), a rotating refresh token stored hashed, revocation on logout, and an absolute session lifetime (for example 30 days) after which re-login is required.
- Acceptance: tests that (1) logout invalidates the refresh token; (2) a refresh token cannot be reused after rotation; (3) the absolute lifetime ends the session; (4) password reset still revokes all sessions.

**F-08 — P1 — Google sign-in returns the session JWT in a URL query string.** [V]
- Evidence: `backend/src/routes/auth.js:293` — `res.redirect(appendQueryParameter(process.env.DESKTOP_REDIRECT, 'token', signToken(...)))`.
- Impact: the bearer token can land in OS or browser history, crash reports, proxy logs, or a `Referer` header on the next navigation.
- Fix: a one-time authorization code, stored server-side with a short TTL and exchanged by a POST from the client.
- Acceptance: the token never appears in a redirect URL; the code is single-use and expires in under 60 seconds.

**F-09 — P1 — Account deletion is not atomic across systems.** [V][C]
- Evidence: `backend/src/routes/me.js:68-74` performs, in order: Stripe cancellation (network), partner revocation, partner-store purge (separate store), then a Mongo transaction (`me.js:82-94`). A failure after the purge leaves the account present with partner data gone.
- Prior observed failure (PR #231 body, [V] via `gh`): `DELETE /me` returned HTTP 500 and left both synthetic tokens valid, because transaction operations were issued concurrently (`Only servers in a sharded cluster can start a new transaction at the active transaction number`). PR #231 fixed the concurrency by serializing operations. That fix is sound, and the CI run that verified it used a real replica set.
- Residual risk: the ordering across the Stripe, partner-store and Mongo steps is still not a single unit, and there is no deletion-state record to resume from.
- Proposed fix: write a `deletion_requested` state first, run idempotent steps with a resumable sweeper, and mark completion last. Revoke tokens at the start, not the end.
- Acceptance: kill the process between each step; the sweeper completes deletion; no token works after the request.

**F-10 — P1 — A tracked file holds a credential-bearing user record.** [V]
- Evidence: `.data/auth-db.json` is tracked (`git ls-files` returns it; blob `223c9919`). It contains one user with a bcrypt `passwordHash`. Its email domain is `example.com`, and it was created 2027-01-01, so it is almost certainly a synthetic test artifact. It is still committed, and `.gitignore` does not exclude `.data/`.
- Impact: hygiene failure; the pattern could later commit real data. Exposure is limited because the record appears synthetic.
- Fix: remove it from the index, add `.data/` to `.gitignore`, and check whether the file was ever used as a real store. History rewrite is not needed for a synthetic record and is not authorized by this audit.

**F-11 — P2 — Login has no account-level protection.** [V]
- `backend/src/routes/auth.js:49` limits sign-in to 30 attempts per 15 minutes per IP. There is no per-account lockout or escalating delay, so distributed guessing against one account is not limited. Signup returns 409 for existing emails (enumeration), which is a common trade-off but should be recorded as accepted.

### D3. Backend, database and data integrity

**F-12 — P0 — No backup or restore exists for the production database.** [V][C]
- Evidence: `docs/DEPLOY_BACKEND.md` places production on MongoDB Atlas; the production tier is not verifiable from the repo (PR #230 records free-tier setup). If it is M0, Atlas documents that free-tier backups are an optional, billed private-preview subscription that takes **daily snapshots retained for four days**, and that it is not enabled by default. Point-in-time restore is not available on M0 ([MongoDB Atlas free cluster backups](https://www.mongodb.com/docs/atlas/backup/cloud-backup/free-cluster-backup/)).
- Impact: a deletion bug, a bad migration, or a cluster failure can lose all accounts, sessions, and credit balances. The recovery point is undefined. The ₹0 constraint conflicts with any backup, so this is an owner decision.
- Fix: enable the Atlas free-cluster backup (billed, capped by Atlas at $3/month) or a scheduled `mongodump` to owner-controlled storage, and run a documented restore drill. Define RPO (for example 24 h on the free tier) and RTO.
- External access: Atlas project owner action and any billing consent.

**F-13 — P1 — Optional revision checks allow lost updates.** [V]
- Evidence: `backend/src/routes/sessions.js:87` enforces `revision` only when `expectedRevision` is supplied. The desktop design-rehearsal save passes an `expectedRevision` (`src/DesignRehearsal.jsx:49`); mobile session PATCH calls do not (`mobile/src/api.ts:342-346` — `saveScore` and `updateSession` send no `expectedRevision`). I did not find an equivalent desktop session PATCH in this audit, so the desktop path is not confirmed. A desktop and a phone writing the same session will last-write-win.
- Fix: require `expectedRevision` on every PATCH from clients that can run offline or on two devices; make the server reject unversioned writes for those routes; add the mobile call.
- Acceptance: a test with two clients and a stale revision receives 409 from both desktop and mobile paths.

**F-14 — P2 — The session-history cap is checked then inserted (race).** [V]
- `backend/src/routes/sessions.js:47-49` counts, then creates (`:56`). Concurrent creates can exceed the 500-session limit. Low impact; fix with a unique per-user counter or a conditional insert.

**F-15 — P2 — Personal data is stored in plaintext with no retention policy beyond live companion TTL.** [V][C]
- Resume text (up to 300 KB, `me.js:32`), transcripts and notes (`sessions.js`, `transcript` arrays) are stored in Mongo without field-level encryption. Only `LiveCompanion` has a TTL index (`models/LiveCompanion.js:35`). There is no documented retention period for sessions, documents or transcripts, and no hosted data-export route.
- Fix: a written retention rule, an export endpoint, and deletion coverage test for every collection. Field encryption is optional at this stage; retention and export are required before charging (privacy-by-design gap).

**F-16 — P2 — Cross-cutting consistency: the `Usage` counters are updated with the right primitives, but plan limits are not cost-bounded.** [V]
- The atomic reservation primitives (`backend/src/store.js` `reserveLlmUsage`, `reserveSttUsage`, the lease functions) are correct and use predicate updates. The risk is the limit values, covered in F-02, not the concurrency.

### D4. Security and integrity (strengths and gaps)

**Strengths verified [V]:**
- Razorpay webhooks verify the raw-body HMAC with `timingSafeEqual` (`razorpay.js:32-40`) and re-read the order, payment or subscription from the Razorpay API before granting anything (`razorpay.js:41-150`). Client-reported success is never trusted.
- Stripe webhooks use `constructEvent` with the signing secret (`billing.js:289`).
- Checkout refuses to run without a webhook secret (`razorpay.js:167-168`, `billing.js:117`) — fail closed.
- Credit purchases are idempotent across retries and deletions via unique indexes on `creditPurchaseIds` and `leases.leaseId` (`store.js:675-700`).
- Every session and document query is scoped by `user: req.userId` (`sessions.js`, `documents.js`).
- Electron windows use `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` (`electron/main.cjs:477, 510, 1382`).
- Hosted config validation refuses to start with weak or missing secrets and requires HTTPS origins outside loopback (`backend/src/hostedConfig.js`).
- Production dependency audit is clean (root prod: 0 vulnerabilities; backend prod: 0). Full root tree: 8 findings (7 low, 1 moderate), 0 high. [V]

**F-17 — P1 — Website has no security headers or CSP.** [V]
- `vercel.json` contains no `headers` block. The live site should be checked for CSP, HSTS, `X-Frame-Options` and `Referrer-Policy`. Because the site will host checkout entry points, these matter before the first payment. Railway static sites support a `_headers` file and Vercel supports `headers` in `vercel.json`; either is a small change.

**F-18 — P2 — Unauthenticated outbound fetch in the BYOK profile.** [V]
- `backend/src/hostedConfig.js:131` lets `POST /api/public-job-description` bypass auth in BYOK mode. It is limited to Greenhouse and Lever hosts and refuses redirects (per PR text and `shared/companyBoards.js`), so SSRF is constrained. It still allows unauthenticated outbound requests capped only by the per-IP limiter. Fix: require auth, or remove the route from the hosted profile.

**F-19 — P2 — Desktop token storage falls back to plaintext when OS encryption is unavailable.** [V]
- `electron/main.cjs` `writeUserEnvText` (~lines 282–296) encrypts with `safeStorage` only when available; otherwise it writes the BYOK key file as plaintext with mode 0600. On Linux without a keyring, keys are plaintext on disk. Windows and macOS are the shipped targets; verify the fallback and surface a warning.

**F-20 — P3 — Content-Security-Policy in the desktop server allows `'unsafe-inline'` for styles.** [V] (`server.js:49`). Acceptable for a local UI; tighten when the renderer is next refactored.

### D5. API architecture, duplication and packaging

**F-21 — P1 — The hosted backend does not boot from its own manifest.** [V]
- `backend/package.json` declares 12 dependencies. Backend code and its imports use `openai` (`api/_lib/core.js:6`, reached from `backend/server.js` through `apiRoutes`) and `stripe` (dynamic import at `backend/src/routes/billing.js:15`). Neither is declared in `backend/package.json`.
- Reproduced: copied `backend/`, `api/` and `shared/` into an isolated directory and ran `npm ci` inside `backend/`. `node backend/server.js` failed with `ERR_MODULE_NOT_FOUND`, and `import('./api/_lib/core.js')` failed with `Cannot find package 'openai'`. `import('stripe')` also failed.
- Why production works: `backend/Dockerfile:61` copies the **root** `node_modules`, where both packages exist. The documented Nixpacks fallback in `railway.toml` (`npm --prefix backend ci`) would fail to start.
- Fix: declare `openai` and `stripe` in `backend/package.json` with lockfile update; add a CI job that runs `npm --prefix backend ci` in a clean copy and boots the server.
- Acceptance: the isolated-copy boot test passes in CI.

**F-22 — P1 — Three API surfaces and a dead fourth.** [V]
- (1) `server.js` — desktop local server, registers `registerApiRoutes`. (2) `backend/server.js` — hosted server, registers the same routes plus billing, partners and auth. (3) `api/*.js` — nine Vercel serverless wrappers around the same library, gated by `api/_lib/publicProxyGuard.js:3-4` to return 403 on Vercel by default, with live rewrites in `vercel.json:16-22` (`/api/models`, `/api/ats-score`, etc.).
- Impact: the Vercel surface is maintenance cost with no user value in production; the rewrites make the site look like it has an API, and the code path returns 403 unless the env flag is set (live check inconclusive).
- Fix: delete the Vercel `api/*.js` wrappers and the `vercel.json` rewrites after confirming no external consumer (keep `api/_lib` as a library, which both local and hosted already import).
- Acceptance: `npm test` and `verify:architecture` pass; no route in `vercel.json` remains.

**F-23 — P2 — Process-local state breaks horizontal scaling.** [V]
- `backend/src/arch.js:11` (`circuits`) and `:18` (`perf`), `productEvents` (≤1000 entries), and the in-memory `express-rate-limit` stores (`backend/server.js:127-129`). The code already says this must be scoped before hosted scale-out (`arch.js:13-16`). Safe with exactly one replica. Document the constraint in `railway.toml` and do not add a second replica until fixed.

**F-24 — P2 — Duplicate, drifting dependency declarations.** [V]
- Root and `backend/package.json` both declare mongoose, express, multer, pdf-parse, mammoth, and others at the same versions today (checked). Two manifests will drift. Consolidate to one resolution path (the root) with `backend` as a workspace, or document the single source of truth.

### D6. AI architecture and answer quality

**F-25 — P1 — The ARCH routing lane costs more and its quality benefit is unmeasured.** [M]
- I ran the offline pilot harness (`node evals/pilot/run.mjs`, provider calls: 0) and the router report (`node evals/router/routing-report.mjs`):
  - CostSave (A vs B): **−47.2%** (interval reported by the harness: −49.1% to −45.2%; negative means A costs more).
  - Mean prompt characters per case: A **5,027.8** vs B **3,416.6** (A adds +1,611 per case), over 148 paired cases (6 unpaired cases dropped).
  - Gain@BestSingle: `insufficient_data` — quality scores exist only for B; live arms "need an authorized key budget".
  - The report's own conclusion: "quality is unknown, so no routing decision in this report is justified on answer quality."
- Impact: the lane adds cost and latency with no demonstrated improvement.
- Fix: for launch, route managed AI to one model and remove the ARCH lane from the managed path. Re-introduce routing only after a paid, owner-authorized quality evaluation shows a measured gain. Prompt characters are a proxy; convert to billed tokens before any money claim.

**F-26 — P2 — Answer-quality and speech evaluations are mostly structural.** [M][C]
- The benchmark dry run (`node evals/benchmark/run.mjs --dry-run`) plans 104 held-out requests and makes no provider calls; the pilot scores control-plane behavior (classification, gates, grounding rejection), not model answers. Both are honest about this. They do not prove interview-answer quality, speaker identification or live latency. Those need a consented, owner-authorized evaluation with a written rubric and inter-rater check.

**F-27 — P2 — Cancellation, retries and circuit breakers are in-process and untested at the provider boundary.** [V][C]
- Circuit state (`arch.js:11`) resets on restart and is not shared. There is no evidence from a provider outage drill. Add per-provider timeouts and a documented fallback policy; test with a forced 503 from a fake provider.

### D7. Client, desktop and mobile

**F-28 — P1 — Public website cannot sign users in.** [V]
- The live bundle has an empty web-auth origin (see §0). By design the site refuses to submit credentials (`scripts/web-auth-config.mjs`, `docs/DEPLOY_BACKEND.md`). Result: a visitor who wants to buy on the web cannot sign up. Desktop and mobile remain the only account paths.
- Fix options: (a) decide that the first customer signs up in the desktop or mobile app, and keep the web site marketing-only; or (b) set `VITE_WEB_AUTH_API_BASE` to the Railway origin, add the website origin to `CORS_ORIGIN`, and set `VERIFY_URL_BASE`/`RESET_URL_BASE` to the website's pages. Option (a) is cheaper and safer for the first customer.
- External access: Vercel build environment variable and Railway `CORS_ORIGIN` change, both owner actions.

**F-29 — P2 — Mobile has no offline store, despite offline-safe claims.** [V][C]
- `mobile/src/api.ts` uses `expo-secure-store` for the token only. History is fetched live (`mobile/App.tsx:285`). Issue #24 ("Offline-safe mobile history and explicit sync state") is still open. Docs should say "online only" until an outbox exists.

**F-30 — P2 — Large, multi-responsibility UI and Electron files.** [V]
- `src/LiveCompanion.jsx` (2,668 lines), `electron/main.cjs` (2,210), `api/_lib/core.js` (2,050), `electron/recording-store.cjs` (1,774), `mobile/App.tsx` (685 in one file containing all screens and state). Split by responsibility when touched; do not rewrite.

**F-31 — P3 — Accessibility, keyboard navigation and responsive behavior were not verified.** [U]
- No browser run or device run was performed. Treat as unknown until a browser smoke is run.

### D8. Delivery, CI/CD and verification

**F-32 — P2 — Local verification is not representative of CI.** [V]
- The sandbox runs Node **v22.22.3** while `package.json` and `backend/package.json` require `>=24 <25`. The real-Mongo integration tests (`backend/src/store.mongo.integration.test.js`, `store.release.test.js`) were skipped locally (25 skipped in total), so transaction behavior was **not** re-proven here. CI's `desktop-ci.yml` runs them with a Mongo 8.0 service. Rely on CI for those, and keep that job required.

**F-33 — P2 — Docs claim states that the evidence does not yet support.** [V]
- Test counts differ across docs (2,031; 2,122; 2,749). `docs/evidence/VALIDATION_STATUS.md` states hosting, CORS, Mongo and real verification are "open", which is correct, while `docs/DEPLOY_BACKEND.md` describes a full hosted path. Add a single dated "production facts" table, generated or checked by `verify:docs`.

**F-34 — P2 — Release automation is correctly gated, but `main` pushes trigger two Windows jobs.** [V]
- `release.yml` publishes only when `.github/release-request.json` changes, and `unsigned-public.yml` only when `.github/unsigned-release-request.json` changes. Both are path-gated (good). The Railway backend deploys from `main` with no separate deploy gate in this repo; confirm Railway's "wait for CI" setting and that `/ready` gates traffic.

**F-35 — P2 — Observability gap on the hosted backend.** [V]
- Sentry is initialized in the desktop server (`server.js:16`) but not in `backend/server.js` (no `@sentry` import in `backend/`). Hosted errors reach only Railway logs. Add error tracking (free tier) with content-free reporting, and alert on the `reason` values from F-04.

### D9. Infrastructure and hosting

**F-36 — P1 — The backend's Railway plan and environment are not verifiable from the repo.** [U]
- `railway.toml` has no plan, replica, or region. Railway's Free plan "services sleep when idle, wake on request" ([Railway pricing](https://railway.com/pricing)), which makes the first request after idle slow and can break a mobile sign-in. Owner must confirm the plan and the `CORS_ORIGIN`, `MONGO_URI`, Razorpay, and `RESET_URL_BASE` variables in the Railway dashboard.

---

## E. Migration decision

### E1. Options compared

| Option | Monthly cost (₹0 goal) | Terms and limits verified | Operational fit | Verdict |
| --- | --- | --- | --- | --- |
| **1. Keep Vercel static + Railway API (current)** | ₹0 while the site is not commercial; Vercel Pro cost if it must be commercial | Vercel Hobby is "personal or non-commercial" only ([Terms §4](https://vercel.com/legal/terms)) | Works. Dead `api/*` surface to delete. | **Keep for now**, but resolve the commercial-use question before the first payment. |
| **2. Railway static site + Railway API** | Static sites are free on all Railway plans ([pricing](https://railway.com/pricing)) | Free plan has **no custom domains** ("Trial only" in the pricing table), so a branded domain needs a paid plan (Hobby $5 minimum, or Pro $20). Hobby is described for side projects; Pro for "teams shipping production applications" | Removes a vendor. Supports `_headers` and redirects. | **Viable after the domain question is resolved.** Costs a paid plan for a domain. |
| **3. Vite build served by the Express backend** | Compute is billed per use on the API service | Railway Free sleeps idle services; static from Express has no CDN | Couples website deploys to API deploys; API gets static bandwidth; worse latency | **Reject.** Adds load and coupling to the API for no benefit. |
| **4a. GitHub Pages for the marketing site** | ₹0 | GitHub Pages "is not intended for or allowed to be used as a free web hosting service to run your online business, e-commerce site" ([GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)). No custom response headers. | Zero new accounts. Cannot host any transaction. | **Only for a site that never takes payments or sells directly.** |
| **4b. Cloudflare Pages** | ₹0 (tier limits to verify) | **Not verified in this audit.** Check its current terms for commercial use and its header support before relying on it. | Strong CDN and `_headers` support | **Candidate, pending terms check.** |

### E2. Recommendation

1. **Do not migrate the website now.** The only pressing item is the commercial-use question (F-05). Ask Vercel support in writing whether the pricing and upgrade pages constitute commercial use. Record the answer.
2. **If the answer is "commercial" or the site will start a checkout:** move the static site to a host whose free tier allows commercial use (verify Cloudflare Pages), or buy Vercel Pro. Railway static is a fallback only if you accept a paid plan for a custom domain.
3. **Keep the Railway backend.** Move it off Free (which sleeps) before any paying customer. Confirm the plan in the dashboard (owner action). Railway's own pages describe Hobby as for side projects and Pro as for production. Owner must read the current terms and choose.
4. **Consolidate the API surface** (F-22) before migrating anything. Migration of the Vercel `api/*` wrappers is not needed; they are dead and should be deleted.
5. **Do not remove Vercel or move MongoDB** while the site and backend still work. The brief forbids unnecessary migration, and the evidence does not justify it.

### E3. Migration plan (for the website, only if step E2-2 applies)

**Pre-migration checks**
1. Record the current live site: `curl -sI https://mock-mate-theta-nine.vercel.app/` headers, `/pricing.html`, `/download.html`, `/product-release.json`, and `/sitemap.xml` if present.
2. Inventory every external link to the Vercel origin (marketing, skills registry, READMEs, and the skills `plugin.json`).
3. Snapshot the build: `npm run build && npm run verify:vite-output`.
4. Confirm the current Vercel `vercel.json` rewrites are removed or redirected (F-22) so nothing depends on them.

**Staging validation**
5. Deploy the identical `dist/` to the new host on a preview URL (owner action in that host's dashboard).
6. Verify: HTML routes, `/product-release.json`, installer download links (GitHub release URLs), Open Graph image, canonical URLs, `robots.txt`, and `sitemap.xml`.
7. Verify security headers: CSP (with the existing `connect-src` to the Railway origin), HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Frame-Ancestors`.
8. Confirm the website's web-auth origin decision (F-28) and that CORS on Railway allows only the new site origin.

**Cutover criteria**
9. All checks in steps 5–8 pass on the preview, twice, from a clean browser profile.
10. DNS TTL lowered at least one TTL-period earlier (owner action at the registrar).
11. Canonical and Open Graph tags still point at the final domain.

**Cutover**
12. Switch the custom domain (or the canonical origin). Keep the Vercel deployment live for at least 14 days.

**Rollback**
13. Revert DNS to the previous target (keep it unchanged until day 14). Vercel remains the fallback, so no data moves.
14. Monitor: HTTP 5xx on the site, Railway `/health`, Razorpay webhook success rate, and desktop/mobile sign-in success for 48 h.

**Not needed**: MongoDB migration; backend migration; desktop or mobile client change (they call the API origin, which is unchanged).

### E4. Hosting summary for the owner

- **Cost today:** ₹0 for the static site only if the use is non-commercial. Railway's plan is unverified; its Free plan sleeps.
- **Cost after the first sale (expected):** Railway Hobby or Pro (the owner chooses, and terms should be re-read); Vercel Pro or equivalent static host; Atlas backup subscription (up to $3/month on M0 per Atlas) or a scheduled dump; Sentry free tier.
- **Key risks:** Vercel commercial-use pause without notice; Railway Free sleep; Atlas data loss (tier unverified; M0 has no default backups); unresolved price currency.

---

## F. Prioritized execution roadmap

Categories: **[R]** repository defect, **[I]** infrastructure work, **[O]** owner action, **[X]** external approval gate.

### P0 — production, data-loss or payment-integrity blockers

| # | Item | Cat | Finding |
| --- | --- | --- | --- |
| P0-1 | Cancel Razorpay subscriptions on account deletion; fail closed | [R] | F-01 |
| P0-2 | Enable a backup for the production database and run one restore drill; define RPO/RTO | [O] + [I] | F-12 |

Neither P0 is done by this audit. P0-1 has an owner-side verification requirement (Razorpay test mode).

### P1 — first-customer requirements

| # | Item | Cat |
| --- | --- | --- |
| P1-1 | Declare `openai` and `stripe` in `backend/package.json`; add clean-copy boot test | [R] F-21 |
| P1-2 | Single auth model: short access token, rotating refresh, real logout, absolute session lifetime | [R] F-07 |
| P1-3 | Replace the Google callback's URL token with a one-time code | [R] F-08 |
| P1-4 | Make deletion resumable and revoke tokens first | [R] F-09 |
| P1-5 | Require `expectedRevision` for PATCH from desktop and mobile; add mobile call | [R] F-13 |
| P1-6 | Remove the Vercel `api/*` wrappers and `vercel.json` rewrites | [R] F-22 |
| P1-7 | Route ARCH off the managed path; one model for managed AI | [R] F-25 |
| P1-8 | Cap managed usage with a cost-derived limit; remove "effectively unlimited" Pro | [R][O] F-02 |
| P1-9 | Decide currency and price; one source of truth for price/plan/entitlement | [O] F-03 |
| P1-10 | Reconcile unattributed Razorpay captures; alert and manual refund procedure | [R][O] F-04 |
| P1-11 | Ask Vercel support about commercial use in writing; act on the answer | [O] F-05 |
| P1-12 | Razorpay test-mode run: order, subscription, refund, cancel; record evidence | [O][X] F-06 |
| P1-13 | Website security headers and CSP (or defer the site to marketing-only) | [R] F-17 |
| P1-14 | Decide web sign-up path (desktop/mobile first, or configure the web origin) | [O] F-28 |
| P1-15 | Confirm Railway plan, sleep behavior, and all production variables | [O] F-36 |
| P1-16 | Remove tracked `.data/auth-db.json`; ignore `.data/` | [R] F-10 |
| P1-17 | Privacy notice, terms, refund and cancellation policy, data-deletion statement | [O][X] §H |

### P2 — reliability and growth

| # | Item | Cat |
| --- | --- | --- |
| P2-1 | Error tracking on the hosted backend | [I] F-35 |
| P2-2 | Retention rule and export for sessions, documents, transcripts | [R][O] F-15 |
| P2-3 | Per-account login lockout or escalating delay | [R] F-11 |
| P2-4 | Make process-local breakers and rate limits shared before a second replica | [R] F-23 |
| P2-5 | Session-cap race fix | [R] F-14 |
| P2-6 | Auth the public job-description route in BYOK, or remove it from the hosted profile | [R] F-18 |
| P2-7 | Electron: warn and refuse plaintext fallback for secrets | [R] F-19 |
| P2-8 | Consolidate dependency manifests | [R] F-24 |
| P2-9 | Real-Mongo CI job required on every PR touching auth, billing or sessions | [R] F-32 |
| P2-10 | One production-facts table, checked in CI | [R] F-33 |
| P2-11 | Provider-outage drill with a fake provider (503, timeout) | [R] F-27 |
| P2-12 | Mobile offline outbox, or document history as online-only | [R] F-29 |
| P2-13 | Split the largest UI/Electron files when next touched | [R] F-30 |
| P2-14 | Load test: 10 and 100 concurrent users against a staging API | [R][X] §G |

### P3 — optional future

- Field-level encryption for resume and transcripts (F-15).
- Content-security tightening for desktop renderer styles (F-20).
- Browser and device E2E matrix (F-31); physical Windows, Android and iOS acceptance remain external gates.
- Partner integrations (§J) beyond the single pilot.

### External approval gates (not to be claimed as done by engineering)

- Razorpay merchant verification, bank settlement, live keys, and live webhooks.
- Tax (GST) registration and invoicing.
- Legal review of terms, privacy, refunds, and data processing.
- Vercel commercial-use answer; Railway plan terms.
- Partner approvals: Agensi, ANG Skills, Agent Skill Exchange publisher review; AgentCall, SproutsData and Unstop contracts; Apify marketplace; HackCulture/HirePrise (no partnership exists).
- Physical Windows, Android and iOS acceptance; signed installers (Authenticode, Apple and Android signing).

---

## G. Simplification opportunities

**Remove**
- The Vercel `api/*.js` wrappers (nine files, one shared handler) and the `vercel.json` rewrites (F-22). The code returns 403 unless the env flag is set; a live check was inconclusive, so treat the production status as unverified.
- `backend/src/routes/connectors.composio.js` and the Composio Drive path, unless a paying customer needs Drive import in the first 90 days. It is "source-only and still needs setup" per the site.
- The ARCH routing lane on the managed path (F-25), and the ABL revision machinery, until a measured quality gain exists. `backend/src/ablRevisions.js` and `backend/src/abl.js` add policy code whose benefit is unmeasured.
- Partner pilots that have no contract: SproutsData runtime, AgentCall voice, institutional pilot, Reactive Resume connector. Keep the developer probes; remove mounted routes until a signed partner is live.
- `.data/auth-db.json` (F-10).

**Consolidate**
- Two `package.json` dependency trees for the backend (F-24), and the two server entry points (`server.js` and `backend/server.js`) that both register the same routes.
- Three session stores on the desktop (localStorage, SQLite pilot, and the session-store bridge). Choose SQLite and migrate the legacy array.
- Duplicate STT paths: the REST `routes/transcribe.js` and the WebSocket `managedSttGateway.js`. Keep one for managed mobile and one for desktop, sharing only the quota code.

**Defer**
- Multi-provider fallback beyond one primary per tier until there is measured demand.
- The skills marketplace and public distribution work, which are separate go-to-market tracks.
- Institutional and teams features.

**Delete candidates to verify**
- `tests/` directory (7 files) vs `backend/src/*.test.js` — confirm no duplicate coverage before consolidating.

---

## H. First paying customer checklist

The smallest product that is reliable, secure and commercially compliant enough to sell to one customer:

**Product**
- [ ] A **time-limited pass** (for example 30 days) priced by the owner (₹ or $; decide once, F-03). Recommended over subscription for the first customer because it is easy to fulfil manually and has no recurring-charge cancellation surface.
- [ ] **BYOK by default.** The customer supplies their own provider keys; MockMate does not pay for AI. Managed AI stays off until F-02 is fixed.
- [ ] Desktop (Windows) plus hosted account and history sync. Mobile is optional for the first customer.
- [ ] Sign-up and sign-in in the desktop or mobile app only (F-28 option a).

**Reliability**
- [ ] P0-1 fixed: deletion cancels Razorpay subscriptions and fails closed (F-01).
- [ ] P0-2 done: production database backup enabled and one restore drill recorded (F-12).
- [ ] Session lifetime and logout revocation (F-07), Google sign-in code exchange (F-08).
- [ ] Backend boots from a clean install (F-21), verified in CI.
- [ ] Railway service not on a sleeping plan; `/ready` gates traffic (live `/ready` returns ok); one replica (F-23, F-36).
- [ ] Error tracking on the backend (F-35).

**Payments**
- [ ] Razorpay test-mode run recorded: order, payment captured, webhook received, credits or pass applied once, refund processed, cancel processed (F-06).
- [ ] Amount, currency and plan are server-owned; the frontend never decides entitlement.
- [ ] Unattributed payments alert and have a manual refund path (F-04).
- [ ] Reconciliation: captured payments equal entitled passes, checked daily.

**Compliance (owner and counsel)**
- [ ] Merchant verification, bank settlement, GST position (external).
- [ ] Terms of service, privacy notice, refund and cancellation policy, and a data-deletion statement that matches F-01 and F-09.
- [ ] Written answer from Vercel on commercial use, or the site moved (F-05).
- [ ] Retention period stated for resumes, transcripts and sessions (F-15).

**Explicitly not required for the first customer**
- Managed AI at scale; ARCH routing; partner integrations; Composio Drive; Stripe (keep the code, do not activate); mobile offline sync; physical-device certification beyond a smoke test the owner signs off.

**Exit criteria before charging the first customer:** all P0 and P1 items in §F are closed or explicitly accepted by the owner in writing.

---

## I. Assumptions, measured values and estimates

**Measured or verified**
- Root Vitest: 298 files, 296 passed, 2 skipped; 2,774 tests, 2,749 passed, 25 skipped (Node 22.22.3, local).
- `verify:architecture`: 352 modules, 9 canonical contracts, 8 privileged exceptions — pass.
- `verify:duplication`: 644 files compared, 0 unapproved pairs — pass.
- `verify:public-boundary`, `verify:auth-config`, `verify:docs` — pass.
- Production npm audit: root 0 vulnerabilities; backend 0 vulnerabilities; root full tree 8 (7 low, 1 moderate).
- Offline pilot and router report: −47.2% CostSave, +1,611 prompt chars per case, 148 paired cases, 0 provider calls.
- Isolated backend boot failure: `ERR_MODULE_NOT_FOUND` for `openai` and `stripe`.
- Live GETs: website responds; `/health` on Railway returns OK; live web-auth origin is empty.

**Assumptions**
- ₹1,000/month Pro (brief's hypothesis) for the break-even arithmetic.
- 2,000 LLM calls and 54,000 STT seconds (900 min) per month as the Pro ceiling, per `shared/commercial/catalog.js` (corrected 2027-01-02; earlier text said 100,000 calls and 500 h).
- Atlas free-cluster backup cost cap of $3/month, per Atlas documentation (applies only if the cluster is M0; tier unverified).
- Railway pricing as shown on its pricing page on the audit date (third-party summaries disagree on the Free credit: $1 vs $5; the official page says $5).

**Estimates (not measured)**
- Break-even per call (F-02) is arithmetic, not cost data.
- The ARCH cost delta is prompt characters, not billed tokens (the report says so explicitly).

**Unknown, needs owner or external access**
- Production Railway plan, environment variables and logs; Atlas cluster tier and backup status; Vercel environment variables; Razorpay test and live configuration; Sentry use; DNS and registrar; physical Windows/Android/iOS behavior; real provider prices; real per-call token usage; browser UI accessibility.

---

## J. Connector and partner readiness

Status is based on repository documentation and code. No partner approval exists in the repository, and none should be inferred.

| Integration | Repository-local | Authenticated provider integration | Hosted acceptance | Cross-platform | Approval required |
| --- | --- | --- | --- | --- | --- |
| Agensi | Nine skill packages, role kit | No | No | Skills only | Publisher and pilot approval |
| ANG Skills | Nine skill packages validated | No | No | Skills only | Platform review, publisher, payout eligibility |
| Reactive Resume | JSON import (desktop and mobile) | No (full round trip open) | No | Import only | Partner agreement |
| AgentCall | Developer probe, consent flags | Probe only | No | Not a live voice integration | Provider account, contract |
| SproutsData | Developer probe, aggregate-only | Probe only | No | No runtime connector | Data rights, contract |
| Unstop | Synthetic design rehearsal | No | No | No | Institutional onboarding, pilot |
| Apify | Local Actor staged and runs | No | No | No | Marketplace and rights |
| Agent Skill Exchange | Nine packages validated | No | No | Skills only | Listing review |
| HackCulture / HirePrise | None (research only) | No | No | No | Verified partner request |
| GitHub, Google Drive, Google Calendar | Desktop connector code | Native consent and keyring not accepted (`VALIDATION_STATUS.md`) | No | Desktop | Provider consent and app verification as required |
| Composio | Hosted route code, 503 until keys | Not configured | No | Drive source-only | Owner-configured key; consent |
| Activepieces | Mentioned in docs and checklists; no runtime integration found in code | No | No | No | Not in the first customer path |

**Recommendation:** none of these directly supports the first paying customer. Defer all of them. The only one worth keeping in view is the skills distribution, because it is free to publish, but its value is acquisition, not revenue. Stop all partner-pilot build work until a signed partner exists.

---

## K. Scalability and reliability by stage

| Stage | Likely bottleneck | Database | AI cost driver | Infrastructure needed | Monitoring needed |
| --- | --- | --- | --- | --- | --- |
| 10 users | Cold starts on a sleeping service; single process | Free M0 is enough for data; needs backup | Negligible if BYOK | One Railway service (always-on), Atlas backup | Error tracking, `/ready` alerts |
| 100 users | Per-request user lookup; in-memory rate limits | Indexes exist; monitor slow queries | Managed AI cap needed | Still one replica; move breakers and limits to shared store only if a second replica is required | Request latency, Mongo slow-query log |
| 1,000 users | Process-local state; WebSocket STT concurrency | Need backups with PITR and a tested restore | Cost-per-answer must be measured | Shared rate-limit store; consider second replica | SLOs, provider error rates, usage reconciliation lag |
| 10,000 users | Connection pool, STT streams, queueing | Dedicated cluster tier; index review | Budgeted provider contracts | Horizontal API with shared state; load-tested | Full tracing, paging, incident process |

All numbers above are **estimates**, not measurements. No load test exists in the repository or its evidence, so no stage can be claimed as validated.

**Stateful components:** MongoDB (durable); in-process breakers, perf maps, rate limiters, lease reconciliation timer (per-instance). **Single points of failure:** one Railway instance, one Atlas cluster, one Razorpay and LLM provider per tier, the owner's personal accounts. **Recovery objectives:** undefined (see F-12). Propose RPO 24 h and RTO 4 h for the free tier; tighten only with revenue.

---

## L. Testing and release evidence (what passes and what it proves)

| Claim | Proves | Does not prove |
| --- | --- | --- |
| 2,749 unit tests pass | Logic under mocks | Real Mongo transactions, real providers, real OAuth |
| Hosted Docker CI boots real Mongo replica set | Signup, session, managed-off, deletion with revocation (per PR #230/#231) | Production Atlas configuration, backups |
| Architecture and duplication gates | Import boundaries and copy-paste budget | Correct product behavior |
| Pilot and router offline report | Control-plane structure and prompt size | Answer quality, latency, cost per answer |
| Benchmark dry run | Scenario planning, deterministic checks | Any model's output quality |
| Web-auth fail-closed tests | No credential submission when unconfigured | That a real web login works |
| Mobile typecheck and domain tests | Type correctness and domain logic | Physical device behavior, store acceptance |

Tests that pass without proving the production behavior they name: the web-auth configuration tests (the live site is unconfigured, which the tests accept by design); the partner probes (synthetic responses); the pilot benchmark ("benchmark" name overstates a control-plane harness).

---

## M. Items I did not do, and why

- **No deployment, publish, payment, or live configuration.** Authorization not given.
- **No provider or paid API calls** (no LLM, STT, Razorpay or Stripe requests).
- **No Mongo integration run locally**: no `mongod` or Docker in this sandbox. CI is authoritative.
- **No browser or device UI testing**: not run here.
- **No load testing**: not authorized; none claimed.
- **No history rewrite, no force-push, no change to PRs or issues.**
- **No secrets requested or recorded.** Checks for credential patterns in tracked files returned no matches; the one committed user record (F-10) was inspected for shape only and not reproduced here.
- **Railway production state beyond `/health`** was not accessible; all Railway plan statements rely on its public pricing page.

Reproduction commands used (all local, free):

```bash
npm ci --ignore-scripts
npx vitest run                       # 296 passed, 2 skipped files; 2,749 tests
npm run verify:architecture
npm run verify:duplication
npm run verify:public-boundary
npm run verify:docs
node evals/pilot/run.mjs --out evals/pilot/out/latest.json   # provider calls: 0
node evals/router/routing-report.mjs
node evals/benchmark/run.mjs --dry-run
npm audit --omit=dev                 # root: 0
npm --prefix backend audit --omit=dev  # 0
# isolated backend boot: copy backend/ api/ shared/, npm ci in backend/, node backend/server.js
```

---

## N. Summary of the highest-leverage next actions

1. **Fix P0-1 (Razorpay on delete)** before any payment is live. It is a small, testable change with high trust value.
2. **Turn on a backup and run one restore drill** (owner decision on ₹0 versus the backup cost).
3. **Stop building:** partner pilots, ARCH routing, Composio and Activepieces, and mobile offline work. None supports a first sale.
4. **Delete the Vercel API surface** and decide the website's commercial-use answer in writing.
5. **Decide the price and currency**, and the first sale format (time-limited BYOK pass, manual fulfilment).
6. **Make the backend boot from its own manifest** so the Railway fallback and the Docker image agree.

---

## O. Owner direction and reconciliation (2027-01-02, appended)

This section records the owner's decisions after the audit. It changes the plan, not the evidence above. No infrastructure, payment, or PR change was made while writing it.

### O.1 Decisions accepted
- **Keep:** React + Vite (not infrastructure; no separate account), Electron, Express modular monolith on Railway, one MongoDB Atlas database, Razorpay for India, GitHub Actions, BYOK first, speech-to-text, and shared contracts.
- **Defer:** Expo mobile launch, managed AI activation (until benchmarked), LiveKit (conditional on multi-user voice need).
- **Migrate:** the public website from Vercel to Railway, but only after verifying static hosting, downloads, API routing, login, and rollback. Website hosting does not move until that verification passes. Vercel is retired only after that.
- **Avoid for now:** Kubernetes, Redis, microservices, extra databases, Next.js, Flutter, or a new desktop framework.
- **Priority order:** (1) auth, session security, data integrity; (2) consolidate hosted API and fix backend dependencies; (3) international billing and payment-integrity tests; (4) benchmark AI quality and cost before managed AI; (5) validate the customer journey and launch internationally; (6) activate partner integrations on demand.

### O.2 Resolved: Stripe and Razorpay both retained (owner decision, 2027-01-02)
- Owner decision: MockMate is **international-first**. **Stripe and Razorpay are both retained** under one shared billing architecture (same catalog, entitlement and subscription contracts). Neither gateway goes live without merchant approval and test-mode verification. The earlier "Defer" entry for Stripe is superseded.
- **Stripe-specific risk to keep in view:** Stripe webhooks are key-verified, but idempotency is business-key based, not event-ID based (see D-findings). Any international launch needs event-ID dedup tests before live keys.

### O.3 Claims re-verified on 2027-01-02 (read-only `gh`)
| Claim from owner | Verified state | Label |
| --- | --- | --- |
| PR #229 merged into `main` at `e66093fab153cd908f4219efc8b40ebdd31e14d5` (2027-01-02T04:29:56Z) | [V] via `gh pr view` |
| PR #229 conflict-free, head `92d6b40` (pre-merge) | `mergeable: MERGEABLE`, `mergeStateStatus: CLEAN`, head `92d6b40270c28cc77ba20652194190608e768e40`, open, not draft | [V] |
| Checks pass | `ios-simulator`, `build-and-smoke`, `verify`, `verify-desktop`, `windows-tests`, `Vercel` all pass; `build` skipped | [V] |
| iOS simulator "still running" | Now **pass** (6m36s) | [V] (newer than the owner's note) |
| Local tests 2,863 passed / 25 skipped | Not re-run in this session. The earlier local run on `main` was 2,749 passed / 25 skipped. The difference is consistent with #229 additions but is unverified here. | [U] |
| Review decision | none (`reviewDecision` empty). Auto-merge is not enabled by this audit's check. | [V] |

Note: the `backend-docker` workflow was not listed among #229's checks, so the owner's "Backend Docker CI passed" claim is not confirmed by this `gh pr checks` output. Verify before merge.

### O.4 Audit findings reconciled with #229 and owner direction
| Finding | Status now | Action |
| --- | --- | --- |
| Unbounded managed AI allowances | Improved in #229 (finite allowances); real cost still unvalidated | Keep P1; benchmark before managed AI |
| Server-owned pricing | Implemented in #229; international checkout gated | Keep; add international checkout tests as launch gate |
| Razorpay cancellation on account deletion | Still outstanding (no Razorpay cancel on the delete path) | **P0**, unchanged |
| Missing standalone backend dependencies (`openai`, `stripe`) | Still outstanding | **P0**, unchanged |
| Tracked auth fixture `.data/auth-db.json` | Still outstanding | P1, untrack and ignore |
| Public website authentication disabled | Live config empty (verified earlier). Owner says "needs verification and configuration"; not fixed | Keep P0 for web auth, fix during website migration verification |
| Database backup and restore | Not independently verified | Owner action: confirm Atlas tier and backup before launch |
| Duplicate hosted API surfaces | Still present (`api/` vs `backend/src/routes/`) | Consolidate, per owner direction |

### O.5 Corrections to my earlier summary
- I said Vercel production `/api/*` 403 was inferred; it remains unverified (live fetch gave no status code).
- The Railway `/livez` and `/ready` failures were transient; both now pass.
- The owner's "Stripe: Defer" versus "Stripe: Retain" is a real conflict, recorded in O.2.

### O.6 Not done in this pass (by instruction)
- No commit, push, merge, close, or edit of PR #229 or any other PR.
- No Railway, Vercel, Atlas, Stripe, or Razorpay change. No live payments. No provider calls.
- No deletion of desktop BYOK runtime or partner integrations.

---

## P. Implementation roadmap for remaining P0 and P1 findings (2027-01-02)

Status of this section: **plan only.** Nothing here is implemented. Each phase needs a separate implementation authorization. Items marked [O] or [X] cannot be completed by engineering alone.

### P.0 Fixed assumptions
- International-first. Stripe and Razorpay are both retained under one billing module. Currencies come from one server-owned catalog (USD, EUR, INR). Prices are owner decisions, not engineering decisions.
- PR #229 is merged (`e66093f`). Its Stripe and Razorpay checkout and webhook validation is the starting point. Do not duplicate it.
- No live payments, no new paid services, no provider calls, and no infrastructure change without explicit authorization.
- Vercel migration is gated on verification. Website stays on Vercel until Railway hosting is proven.

### P.1 Phases
Each item lists the fix, the acceptance test, and the gate. "Done" means the acceptance test passes in CI or in a recorded test-mode run, not that the code exists.

**Phase 1 — Repo stabilization (no spend, no infra change)**
| Item | Fix | Acceptance | Cat |
| --- | --- | --- | --- |
| P1-1 (F-21) | Declare `openai` and `stripe` in `backend/package.json`; remove dependence on root `node_modules` | Clean-copy `npm ci` in `backend/` then boot `backend/server.js`; CI job required | [R] |
| P1-16 (F-10) | `git rm --cached .data/`; ignore `.data/`; confirm no hosted dependency first | Tracked-file scan shows no `.data/` entries; tests pass | [R] |
| P2-8 (F-24) | Consolidate the 12 duplicated dependency declarations after P1-1 | `verify:*` gates pass; one declared owner per package | [R] |

**Phase 2 — Authentication and session security**
| Item | Fix | Acceptance | Cat |
| --- | --- | --- | --- |
| P1-2 (F-07) | Short access token, rotating refresh token, server-side logout, absolute session lifetime | Test: logout revokes refresh; replayed refresh rejected; expired absolute session rejected | [R] |
| P1-3 (F-08) | Google callback returns a one-time code, exchanged by POST; no JWT in query string | Test: JWT absent from redirect URL and logs; code single-use and short-lived | [R] |
| P1-5 (F-13) | Require `expectedRevision` on session PATCH from desktop and mobile | Test: stale revision returns 409 from both clients; mobile sends revision | [R] |
| P2-3 (F-11) | Per-account login lockout or escalating delay | Test: N failed logins trigger delay; success resets | [R] |
| P1-14 (F-28) | Decide web sign-up path; configure web auth origin or ship desktop/mobile-first | Owner decision recorded; if web enabled, signup, verify, login, reset pass on the live origin | [O] |

**Phase 3 — Payment integrity (international-first, one billing module)**
| Item | Fix | Acceptance | Cat |
| --- | --- | --- | --- |
| P0-1 (F-01) | On account deletion, cancel Razorpay subscriptions as well as Stripe; fail closed if cancel fails; outside the Mongo transaction, resumable | Test: deletion with active Razorpay subscription calls cancel; on cancel failure deletion is not marked complete | [R] |
| P1-4 (F-09) | Make deletion resumable; revoke tokens first | Test: interrupted deletion resumes to completion; token rejected immediately | [R] |
| P1-8 (F-02) | Replace unlimited Pro with a finite allowance derived from measured cost | Test: allowance exhaustion returns a clear limit; cap values come from the catalog | [R][O] |
| P1-9 (F-03) | One catalog for USD, EUR, INR; owner sets prices | Single source; pricing page, checkout and entitlement read it; owner approval recorded | [O] |
| P1-10 (F-04) | Reconcile unattributed captures; alert; manual refund runbook | Test: unmatched capture is not entitled and raises an alert | [R][O] |
| P1-12 (F-06) | Razorpay and Stripe test-mode runs: order, subscription, refund, cancel, webhook replay | Recorded test-mode evidence; no live keys | [O][X] |
| P2-new | Stripe webhook dedup by event ID, in addition to business-key idempotency | Test: same event delivered twice applies once | [R] |

**Phase 4 — Data recovery**
| Item | Fix | Acceptance | Cat |
| --- | --- | --- | --- |
| P0-2 (F-12) | Enable production database backup (Atlas tier and backup decision); run one restore drill into a separate cluster; set RPO and RTO | Restore drill record with timestamps; RPO and RTO written down | [O][I] |
| P1-15 (F-36) | Confirm Railway plan, sleep behavior, production variables | Owner-recorded config snapshot; `/ready` reachable | [O] |

**Phase 5 — Website hosting migration (Vercel to Railway, gated)**
| Item | Fix | Acceptance | Cat |
| --- | --- | --- | --- |
| P1-13 (F-17) | Security headers and CSP on the website, in whichever host serves it | Headers present on live origin; CSP does not break pages | [R] |
| Migration gate | Railway static hosting: downloads, SPA routing, login, rollback verified on a preview URL | All five checks pass; rollback tested; no DNS switch until then | [I] |
| P1-6 (F-22) | Remove `api/*` wrappers and `vercel.json` rewrites once the backend serves the same routes | Frontend callers verified; no 404 on used routes after removal | [R] |
| P1-11 (F-05) | If Vercel stays: written commercial-use answer. If migrated: retire Vercel after gate | Owner action recorded | [O][X] |

**Phase 6 — AI cost control**
| Item | Fix | Acceptance | Cat |
| --- | --- | --- | --- |
| P1-7 (F-25) | Route ARCH off the managed path; one managed model | Routing test shows one model in managed mode | [R] |
| P1-8 (F-02) | Cost-derived managed cap (see Phase 3) | Cap derived from measured cost per call | [R][O] |
| Benchmark | Run the dry-run plan; live run only with owner authorization and a spend ceiling | Live benchmark requires `MOCKMATE_RUN_BENCHMARK_LIVE=1` and owner approval; no fabricated numbers | [O][X] |

**Phase 7 — Legal and launch gates (not engineering-completable)**
| Item | Fix | Cat |
| --- | --- | --- |
| P1-17 | Privacy notice, terms, refund and cancellation policy, data-deletion statement | [O][X] |
| GST and tax | Registration and invoicing decision | [O][X] |
| Merchant verification | Razorpay and Stripe merchant approval, bank setup, live keys | [O][X] |

### P.2 Order of execution
1. Phase 1 (repo only) and P0-1 (deletion cancels Razorpay), as one reviewed change.
2. Phase 2 and Phase 3 together; Phase 3 depends on Phase 2's revocation.
3. P0-2 (backup and restore drill) before any customer data is accepted.
4. Phase 5 migration, only after the gate passes.
5. Phase 6 AI cost control, before any managed AI is activated.
6. Phase 7 gates, owner-driven, in parallel.

### P.3 What this roadmap deliberately does not add
No Redis, Kubernetes, microservices, extra databases, Next.js, or new desktop framework. The modular monolith on Railway with one MongoDB database is kept.

---

## Q. Implementation status (branch `arena/73f89c51-mockmate`, 2027-01-02)

This section records what was implemented after the roadmap. Commits are on this branch. Nothing was deployed, no live payment was enabled, no provider was called, and no PR was altered.

### Q.1 Done in repository (with tests)
| Item | Commit | What changed | Evidence |
| --- | --- | --- | --- |
| P0-1 Razorpay cancel on deletion | `284644a` | Deletion cancels open Razorpay subscriptions, fail-closed. Closed ones are skipped, so retries work. | `razorpay.cancelOnDelete.test.js` (5), `me.delete.test.js` (8) pass |
| P1-1 Backend manifest | `284644a` | `stripe` declared in `backend/package.json`. **Correction:** `openai` stays in the root manifest, because `api/_lib` and `shared/` are root-owned and the Dockerfile installs both trees. | Clean copy with Dockerfile layout: `npm ci` in root and backend, then `node backend/server.js` serves `/livez` |
| P1-16 Tracked state file | `284644a` | `.data/auth-db.json` untracked; `.data/` ignored. File kept on disk. | `git ls-files .data` is empty |
| P1-4 Deletion ordering | `284644a` | Tokens revoked first, then billing cancels, then data purge. A failed deletion is retried after sign-in. | Ordering test in `me.delete.test.js` |
| P1-2 Sessions (partial) | `9eed4ab` | Logout revokes all tokens (signs out all devices). Refresh keeps original `iat`; sessions end after 30 days (`SESSION_ABSOLUTE_SECONDS`). | `auth.session.test.js` (7) pass |
| P1-3 Google code | `9eed4ab` | Callback redirects with a single-use 60 s code. `POST /auth/google/exchange` returns the token. Web client updated. | Exchange single-use and expiry tests |
| P1-5 Revision on mobile | `b810999` | Mobile PATCHes send `expectedRevision`. Server returns 409 on conflict. | Mobile `typecheck` and `test` exit 0 |
| Stripe event dedupe (P2 item) | `feba85c` | Each Stripe event ID recorded once. Processed events are acknowledged without side effects. Failed ones are reprocessed. | `billing.webhookDedupe.test.js` (3) pass |
| P1-10 Unattributed captures (partial) | `78f5611` | Explicit `UNATTRIBUTED` log lines for credit orders and subscriptions. Runbook: `docs/PAYMENT_RECONCILIATION.md`. | Log-line tests in the Razorpay suite |
| P1-13 Website headers (partial) | `e0b398e` | Enforced: nosniff, referrer policy, `X-Frame-Options: DENY`, permissions policy (mic and camera kept for same origin). CSP in Report-Only. | `vercel.json` valid; build passes |

### Q.2 Verified, no code change
- **P1-7 ARCH routing:** on the managed path, `enforceManagedModelPolicy` (`backend/src/middleware/meter.js:259-265`) already replaces `modelStrategy` by plan, so ARCH does not set the managed model. On desktop and BYOK, ARCH still sets a lane. Changing that changes BYOK quality, so it is an owner decision, not a silent change.

### Q.3 Partial or not done, and why
- **P1-2 refresh rotation (not done):** rotating refresh tokens need a server-side refresh store and a change in every client. That is a design change, so it was not rushed. Current bound: 30-day absolute lifetime plus logout revocation.
- **P1-13 CSP enforcement (not done):** enforcing needs the 31 inline `<script>` blocks on 29 pages in `public/` moved out first. Inline event attributes: 0 (verified 2027-01-02; earlier count of 33 was wrong).
- **P1-4 full resumability (partial):** deletion is retry-safe, but there is no persisted deletion job.
- **P1-10 alerting (partial):** logs only. No alerting channel exists in the repo (no Sentry in the hosted backend).

### Q.4 Blocked on owner or external gates (engineering cannot complete)
- **P0-2 backup and restore drill:** requires the Atlas tier decision and a restore drill. Owner action.
- **P1-6 Vercel API removal:** gated on the website migration verification (Phase 5). The rewrites stay until Railway serves the same routes.
- **P1-8 finite managed allowance:** the value must be derived from measured per-call cost. No live benchmark was run, and no paid calls are authorized. Owner decision.
- **P1-9 price and currency:** owner decision on USD, EUR, and INR prices.
- **P1-11 Vercel commercial-use answer:** owner or Vercel support.
- **P1-12 Razorpay and Stripe test-mode run:** needs test credentials from the owner. No keys were requested.
- **P1-14 web sign-up path:** owner decision plus configuration of the web auth origin.
- **P1-15 Railway plan and variables:** owner confirmation.
- **P1-17 legal:** privacy, terms, refunds, GST. Owner and counsel.

### Q.5 Open issue found during verification (not fixed)
- `backend/src/store.release.test.js`, the "Mongo identity lookup failure semantics" group (5 tests), fails on this branch when run in the full suite (`Tests 5 failed | 2876 passed | 25 skipped`). It attempts a real connection to `unit-test`. **Reproduced on the base commit `212f0fc` by appending a single comment line to `store.js`**, so the cause is content-sensitive test fragility that predates these changes. The failing tests never execute the new methods. The root cause was not found. Fix: make the test independent of the real Mongo driver. This must be resolved before merge.

### Q.6 Verification summary
- Backend isolated boot (Dockerfile layout): `/livez` OK.
- Vitest, full suite: 2,876 passed, 25 skipped, 5 failed (Q.5).
- Gates: architecture, duplication, public-boundary, auth-config, docs: all exit 0.
- Web build (`vite build`): exit 0. Mobile typecheck and tests: exit 0.
- Not verified here: real MongoDB integration, Razorpay and Stripe test mode, production deployment, Node 24 CI on this branch.

---

## R. Review of auth and billing changes, and answers to owner questions (2027-01-02)

### R.1 Where data lives (verified)
- **Backend and database:** Railway runs the API. `/ready` reports `store: mongo` on the live backend. MongoDB Atlas is the database. Nothing was moved in this work. The Railway setup was already in place.
- **Website:** still served from Vercel (`mock-mate-theta-nine.vercel.app`). It was **not** migrated. That migration is gated on verification (roadmap Phase 5).
- **File store:** the `.data/auth-db.json` file store is only used when `MONGO_URI` is unset. It is not used in production.
- **Desktop and web data:** profile, session history, saved jobs and live checkpoints are stored **on the device** (localStorage, and SQLite on desktop). Files: `src/lib/profile.js`, `src/lib/accountScope.js`, `src/history.js`, `src/savedJobs.js`, `src/lib/liveCheckpoint.js`. The web and desktop apps do not call the server's `/sessions` API. Only mobile does.
- **"Dummy" data:** none found. `src/lib/interviewJobSeed.js` runs only when the user clicks "Use for Solo/Live".
- **Landing page:** no invented proof. The workflow preview is labelled illustrative. Its "Local-first history" claim matches the code.

### R.2 Auth review
1. **Logout now signs out every device.** Desktop and mobile both call `/auth/logout`. I corrected the desktop comment that said otherwise. This is intended, but you should confirm it is the behaviour you want.
2. **Stolen tokens still work for up to 7 days** (`JWT_EXPIRES`). Logout revokes them, but only after the user signs out. Refresh rotation is not implemented, so the access token is still long-lived.
3. **Refresh stops after 30 days** (`SESSION_ABSOLUTE_SECONDS`). Offline desktop users will be asked to sign in again.
4. **Google one-time codes live in process memory.** This works with one backend replica. With two or more replicas, a code issued by one replica will fail on another. The code also disappears on restart (it lives for 60 seconds, so the risk is small).
5. **Deploy order matters.** Google sign-in needs the backend and web app deployed together.

### R.3 Billing review
1. **Deletion cancels Razorpay immediately.** The customer loses the rest of the paid period and no refund is issued. This is a refund-policy decision, not an engineering one. Owner and counsel decide (P1-17).
2. **Deletion returns 503 when Razorpay keys are missing and subscriptions are open.** This is intentional fail-closed behaviour. In a misconfigured environment, the operator must restore the keys before the account can be deleted.
3. **Stripe dedupe does not lock.** Two simultaneous deliveries of the same event can both process. The business-key checks (purchase IDs) remain the backstop. Making this strict needs a lock.
4. **Unattributed captures are logged, not alerted.** The repo has no alerting channel. The daily log check in the runbook is manual.

### R.4 Status of the remaining items
- **Done since section Q:** the Mongo test fix (the test now passes, and the full suite is green at 2,881 passed). The mobile conflict message, which previously trapped users in a retry loop.
- **Not done, and why:**
  - *Refresh-token rotation (P1-2):* changes the sign-in contract for desktop, web and mobile. It needs your authorization and device testing.
  - *CSP enforcement (P1-13):* needs the 31 inline script blocks (29 pages) moved out of `public/`, and browser testing of every page.
  - *Vercel API removal (P1-6) and website migration:* gated on verification. No migration has happened.
  - *Backup and restore drill (P0-2), Razorpay and Stripe test-mode runs (P1-12), prices (P1-9), managed allowance (P1-8, needs measured cost), Vercel answer (P1-11), web sign-up decision (P1-14), Railway confirmation (P1-15), legal (P1-17):* owner or external. They need your accounts, money or decisions, and cannot be done from the repo.
  - *Resumable deletion (P1-4):* each step is idempotent, so a retry after sign-in completes the deletion. A persisted job is not needed yet.

### R.5 Decisions needed from you
1. **Desktop and web history:** keep local-first (as the landing page says), or move it to MongoDB. Moving it changes privacy and offline behaviour, so I have not changed it.
2. **Hosting on ₹0:** Vercel Hobby is personal and non-commercial only, so it cannot host a paid product. Railway's free plan costs $0 but sleeps when idle. Any other host needs a new account, which I will not create without your approval.
3. **Refresh-token rotation and CSP enforcement:** authorize them, or defer them.

---

## S. Final status of every P0 and P1 item (2027-01-02)

Status key: **Done** (code or docs merged, tests pass) · **Partial** (part of the fix is in) · **Owner** (needs you: accounts, money, decisions or legal) · **Gated** (waits on a verified migration) · **Blocked** (cannot be verified in this environment).

| Item | Status | Notes |
| --- | --- | --- |
| P0-1 Razorpay cancel on deletion | Done | Fail-closed; retry-safe. Live verification needs Razorpay test mode (P1-12). |
| P0-2 Backup and restore drill | Owner | Runbook: `docs/BACKUP_RESTORE_RUNBOOK.md`. Atlas backups cost money; ₹0 means export only. |
| P1-1 Backend manifest | Done | `stripe` declared. `openai` stays in root, which is correct. Clean-install boot verified. |
| P1-2 Sessions | Partial | Logout revokes all tokens; 30-day absolute limit. Not done: refresh rotation; shorter access token (mobile has no refresh, so a shorter token would sign mobile users out). |
| P1-3 Google sign-in code | Done | Single-use 60 s code. Per-replica memory store (one replica only). |
| P1-4 Deletion ordering | Partial | Tokens revoked first; each step idempotent, so retry completes. No persisted deletion job. |
| P1-5 Mobile revision | Done | Sends `expectedRevision`. Conflict message tells the user to reopen; reload-and-merge not built. |
| P1-6 Remove Vercel API and rewrites | Gated | Waits on verified website migration. Not started. |
| P1-7 ARCH routing | Done (verified) | Managed path already enforces the model by plan. BYOK behaviour left unchanged: owner decision. |
| P1-8 Finite managed allowance | Owner | Needs measured cost per call. No live benchmark run; no paid calls authorized. |
| P1-9 Price and currency | Owner | **Mismatch found:** public pricing page says Pro $8–12/month; #229 catalog says Pro $22/month. Pick one. |
| P1-10 Unattributed captures | Partial | `UNATTRIBUTED` logs and runbook. No alerting channel in the repo. |
| P1-11 Vercel commercial answer | Owner | Vercel support or legal. |
| P1-12 Razorpay and Stripe test mode | Owner | Needs your test credentials. None requested or stored. |
| P1-13 Website security headers | Partial | Enforced: nosniff, referrer, frame denial, permissions. CSP Report-Only: enforcing needs inline scripts moved out and a browser to verify. No browser is available here. |
| P1-14 Web sign-up path | Owner | Product decision plus web auth origin configuration. |
| P1-15 Railway plan and variables | Owner | Confirm in the Railway dashboard. |
| P1-16 Tracked state file | Done | Untracked; `.data/` ignored. |
| P1-17 Legal and policy | Owner | Privacy, terms, refunds, GST. Counsel. |
| P2 Stripe event dedupe | Done | Event-ID dedupe plus a 60 s processing lease. |

### S.1 Also changed in this round
- Mobile conflict message; desktop logout comment; Mongo test fixed (full suite 2,883 passed, 0 failed).
- Gates: all five pass. Web build passes. Mobile typecheck and tests pass.

### S.2 Not verified here
Real MongoDB integration, Razorpay and Stripe test mode, production deployment, Node 24 CI on this branch, physical-device mobile and desktop flows, browser rendering of the website.

---

## T. Owner direction on data storage, and practice coverage (correction)

### T.1 Standing requirement (owner, 2027-01-02)
**User data must live in the database or cloud (MongoDB on Railway), not only on the device.** Section R.5 and the handoff previously framed this as an open choice. That was a mistake. The owner's stated direction is server-side storage. This applies to: profile, session history, saved jobs, live checkpoints and other user-generated data.

Exceptions that need an explicit owner decision, not a silent default:
- **BYOK provider keys on desktop.** Stored with Electron safeStorage. Whether these must move server-side conflicts with the BYOK model and security posture. Owner to decide.
- **Recording and audio capture** on the device during live sessions. Transient by nature; the owner decides what must be uploaded and when.
- **Offline use.** If the product must work offline, a local cache is needed. Owner to decide whether that is acceptable as a cache in front of the database.

### T.2 Current state against this requirement (verified)
| Data | Where it lives now | Gap against T.1 |
| --- | --- | --- |
| Session history (desktop, web) | Device (`src/history.js`, `src/lib/desktopSessionStore.js`) | Not in MongoDB. Mobile uses `/sessions`. |
| Profile | Device (`src/lib/profile.js`, scoped localStorage) | Not in MongoDB. `/me/preferences` exists on the server. |
| Saved jobs | Device (`src/savedJobs.js`) | Not in MongoDB. |
| Live checkpoints | Device (`src/lib/liveCheckpoint.js`, `liveSessionPersistence.js`) | Not in MongoDB. |
| Account, billing, sessions API (mobile) | MongoDB via Railway | Compliant. |
| Desktop BYOK keys | Device (Electron safeStorage) | Exception pending T.1 decision. |

### T.3 Best practices already in place (verified in code)
- Server-side sessions scoped to the user on every query.
- Payment entitlements granted only from provider-verified state (Razorpay re-reads the order, payment and subscription). Stripe webhook signatures verified.
- Credit purchases idempotent through unique indexes. Atomic credit reservation.
- Password reset is atomic, and reset revokes existing tokens.
- Google OAuth state compared in constant time. Production fails closed when the link base is missing.
- Electron renderer sandboxed with context isolation and no Node integration.
- No provider keys found in tracked files.
- Architecture, duplication, public-boundary and docs gates enforced in CI.

### T.4 Wrong practices, and their status
| Practice | Status |
| --- | --- |
| Client-side-only sign-out | Fixed: server revokes tokens (section Q). |
| Session token in a redirect URL | Fixed: one-time code (section Q). |
| Deletion that can leave live billing | Fixed for Stripe and Razorpay (section Q). |
| Stripe webhooks without event dedupe | Fixed, with a processing lease. |
| Unbounded session refresh | Partly fixed: 30-day absolute limit. Rotation still open. |
| Backend manifest missing a direct dependency (`stripe`) | Fixed. |
| Tracked state file with a credential-bearing user record | Fixed: untracked. |
| Unbounded managed AI allowance | Open: owner decision on the cap. |
| Public pricing page disagrees with the catalog | Open: owner decision on the price. |
| Free-tier database without backups | Open: owner decision (runbook added). |
| Website on a non-commercial host | Open: owner decision. |
| CSP not enforced; inline scripts on 29 public pages | Open: needs browser verification. |
| Last-write-wins sync on mobile | Partly fixed: revision check; no merge UI. |
| Local-only user data (T.2) | Open: direction set in T.1; per-store design in U.2 and `ARCHITECTURE.md` §2. |

### T.5 Not yet covered end to end
Frontend accessibility and keyboard behaviour (markup-level checks now in `scripts/public-pages.test.js`; rendering still unverified); privacy notice and data-retention enforcement in code (retention still absent — U.2); data export (implemented since — U-2); observability and alerting (no alerting channel in the repo); load behaviour beyond the offline evidence; the Windows, Android and iOS builds; the full web journey in a browser. Coverage of these is a gap, not a pass.

---

## U. T.1/T.5 follow-up: bugs found in the blast-radius pass (2027-01-02, branch `arena/b749afa9-mockmate`)

Commits `55062db` `ca699b9` `86412de` `bba50a6`. This section replaces the four dated working reports that were folded into living docs; durable content now lives in `docs/ARCHITECTURE.md` §2/§5/§11, `docs/guide/security-and-privacy.md`, `docs/ROADMAP.md`, `CHANGELOG.md` and `docs/evidence/VALIDATION_STATUS.md`.

### U.1 Defects found, with blast radius

| # | Defect | Blast radius | Fix | Evidence |
| --- | --- | --- | --- | --- |
| U-1 | **`DELETE /me` left non-financial `CommercialRecord` rows on MongoDB.** `deleteCommercialRecordsForUser` existed in both backends with a comment promising deletion, but no route called it; the file backend filtered those rows inline, so behaviour differed per backend | Every account deleted on Railway kept growth events and the referral profile — a stated-as-deleted record that still exists, and no test covered it | Shared predicate `commercialSurvivesDeletion` / `commercialDeletionFilter`, used by both backends and wired into Mongo `deleteUser` | `backend/src/store.deletion.test.js` (4), incl. a Mongo-query-vs-file-predicate parity test; red/green observed by deleting the `$nin` carve-out. 2 integration cases added but **skipped here** (no `MOCKMATE_MONGO_INTEGRATION_URI`) |
| U-2 | **No account-data export existed.** No route under `/me`; the only `/me/export` in the repo is the institutional partner one. Client "export" was a raw `localStorage` dump shown only in the History error branch plus per-screen downloads | A user could not obtain a copy of their hosted profile, sessions, documents, usage or billing rows — an access request could not be answered at all | `GET /me/export` + cursor-paged `/me/export/{sessions,documents,companion,commercial,usage}`, `no-store`, owner-scoped, `export_store_unavailable` on file deployments; `src/lib/accountExport.js` merges the device-only stores; Account → **Export my data (JSON)** | `backend/src/routes/me.export.test.js` (11), `src/lib/accountExport.test.js` (7) |
| U-3 | **`src/Account.jsx` fallback showed `llmCalls: 100000` / `sttSeconds: 30000 * 60` for pro and max** — the pre-correction F-02 figures, 50× the enforced ceiling, used whenever `auth.limits` was absent | Wrong quota shown to a paying user; it also re-seeded the number this audit exists to retire | Fallback derived from `shared/commercial/catalog.js` through `normalizePlanId` (`max`→`pro`, unknown→`free`) | `src/Account.fallback.test.js` (3); repo-wide re-scan shows no surviving 100k claim outside historical notes |
| U-4 | `listCommercialRecords` ignored `skip` | Any paged caller re-read page 0 forever; would have corrupted the export's ledger section | `skip` honoured in both backends; `limit`/`skip` excluded from match construction | paging assertions in `me.export.test.js` |
| U-5 | **Closed mobile docs drawer stayed in the tab order** (`transform: translateX(-102%)` only) | Keyboard users on ≤760 px tabbed into ~26 invisible sidebar links on all 12 docs pages | `visibility:hidden` + `.sidebar.open{visibility:visible}`; Escape closes the drawer and restores focus to the trigger | `scripts/public-pages.test.js` (3 of its 10 cases) |
| U-6 | Docs pager emitted `<a class="spacer">` with no `href` on 2 generated pages | Anchor with no destination in the published site | `build-docs.mjs` emits a `<span>`; pages regenerated | link test above |
| U-7 | 19 decorative inline SVGs announced as unnamed graphics; 18 pages repeated a nav with no skip link | Screen-reader noise and 4–11 tab stops before content | `aria-hidden="true"` where the icon was not a control's only content; skip link + `id="main"` + one CSS rule | pinned by `scripts/public-pages.test.js` |

### U.2 Corrections to earlier sections

- **§R.1 "`/ready` reports `store: mongo` on the live backend"** — still owner-observed, not re-verifiable from here: no Railway URL appears in `docs/`, `README`, `vercel.json` or the workflows, and there are no credentials. What was verified by booting the backend twice (see the January 2, 2027 entry in `docs/evidence/VALIDATION_STATUS.md`): the field mirrors `storeMode()`, and a process configured for Mongo exits rather than serving when the database is unreachable.
- **Two consequences of that boot test, both new findings.** (a) With `MONGO_URI` unset the backend starts **healthy** in file mode — nothing forces the T.1 configuration, so a mis-set Railway service would run and write users to container storage that is wiped on restart. A guard is one line but changes deploy behaviour → owner decision. (b) With `MONGO_URI` set and Mongo down, the process exits (`server.js:317-319`) and would restart-loop — the safe direction.
- **§T.2 storage mapping is now written** — per-store schema, route (existing or missing), offline behaviour and migration plan in `docs/ARCHITECTURE.md` §2. Verified mismatches worth the owner's eye: desktop session rows carry `rehearsal_*`/`solo_*` ids and `report`/`config`/`setup`/`captureStatus` fields `models/Session.js` will not accept; `normalizeTranscript` would silently drop `role: 'hint'` checkpoint rows; `PATCH /me` accepts 6 of the profile's ~13 fields and `/me/preferences` allowlists two mobile keys; there is **no `SavedJob` model or route at all**; caps disagree (local 60 sessions/90 days, SQLite 10,000, hosted 500). **No migration was implemented**, per instruction.
- **§T.5 export: implemented. Retention: still only stated, nowhere enforced, for user content.** Enforced in code today: companion rows and STT tickets (TTL indexes), local drafts/checkpoints (dropped on read), local recordings (days-mode sweep). Absent: hosted `Session`, `Document`, `User.resume` and the financial ledger rows. No public page promises a period, and `public/trust.html` declines compliance claims, so this is a missing rule rather than a false claim — the number is an owner/counsel decision and was not invented.
- **§S P1-9 re-checked against the catalog** (`CATALOG_VERSION 2027-01-02.1`): `priceFor()` gives ₹0/₹200/₹1,000/₹2,000 and $0/$4/$12/$22; allowances 40/0/700/2,000 calls and 1,800/0/18,000/54,000 s. A scan of 258 currency mentions found `public/pricing.html`, `public/landing.html`, `docs/ENTITLEMENTS.md`, `README.md`, `CHANGELOG.md` **consistent**; `docs/COMMERCIAL_PRICING.md:65-88` (10 figures) and `public/investors.html:85` (1) still carry the pre-catalog USD hypotheses. `src/cost.js` holds provider token rates with an explicit "MUST NOT be used for billing" header — not plan prices.
- **§S P1-13 counts re-confirmed at 31 inline blocks / 29 pages / 0 inline handlers**, and are now asserted by a test so they cannot drift silently.

### U.3 Owner decisions this pass surfaced (engineering cannot close them)

1. Whether a hosted/declared-hosted deployment must **refuse to start without `MONGO_URI`** (U.2).
2. Retention period for hosted sessions, documents and résumé text; and how long financial ledger rows survive a deletion (§T.5, P1-17).
3. Restating or relabelling the USD hypotheses in `COMMERCIAL_PRICING.md` / `investors.html` (P1-9), and whether `BUSINESS_MARKETING_ARCHIVE.md` should keep superseded prices.
4. Publishing v1.8.0 and merging PR #233 — both still **unpublished / open draft** as of this pass; the mobile run `53247260026` had `verify` and `ios-simulator` green with **`build` skipped**, i.e. no signed device artifact.
5. The three T.1 exceptions (BYOK keys, transient capture, offline cache), which gate the sync work in `docs/ROADMAP.md`.
6. Whether `backend/package.json` (**1.1.0**) should track the app version for release traceability.

### U.4 Not verified in this pass

Real MongoDB integration behaviour; any browser rendering, focus-ring or screen-reader check (no browser binary, and the Playwright asset host is outside this sandbox's network allowlist); physical Windows/Android/iOS flows; the published installer bytes; the Electron runtime (`--ignore-scripts` install; `scripts/doctor.mjs` reports the binary missing); Node 24 as the CI runtime; the live hosted `/ready`.
