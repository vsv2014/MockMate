# Verification of unconfirmed claims

Date: 2027-01-02 · Branch: `arena/b749afa9-mockmate`
Scope: step 4 — check what was stated but not verified, and price every dollar/rupee figure against `shared/commercial/catalog.js`.
Each row says **how** it was checked. Anything not directly observed is marked *not verified* rather than inferred.

---

## 1. `/ready` and the `store: mongo` value — now observed live, in both directions

| Configuration | Command | Observed |
| --- | --- | --- |
| No `MONGO_URI` | `PORT=4701 BACKEND_DATA_DIR=/tmp/mmready npm start` then `curl /ready` | `{"ok":true,"store":"file","hosted":false}` · `/health` → `{"ok":true,"service":"mockmate-backend","pid":18788}` · log line `[backend] auth API on http://127.0.0.1:4701 (store: file)` |
| `MONGO_URI` set but unreachable (`mongodb://127.0.0.1:47017/mockmate`) | `PORT=4703 node server.js`, polled at 8 s and 45 s | **no listener at all**; log: `[backend] startup failed: connect ECONNREFUSED 127.0.0.1:47017`, `process.exit(1)` (`backend/server.js:317-319`) |

So the field is honest by construction: it reflects `storeMode()`, which is `'mongo'` only when `MONGO_URI` is present, and a deployment configured for Mongo cannot come up while the database is unreachable — it cannot report `store: mongo` over a dead connection.

**The user's hosted reading is still not independently confirmed.** Nothing in `docs/`, `README`, `vercel.json` or the workflows records the Railway instance's public URL, so there was no address to probe, and I have no credentials for it. `store: mongo` remains an observation on the owner's deployment, not a claim I can re-check from here.

**Two consequences worth the owner's attention, both verified above:**
1. Without `MONGO_URI` the backend starts **successfully** in file mode — nothing forces the Mongo configuration the standing requirement depends on. A mis-set Railway service would run, look healthy, and write users to the container filesystem, which is wiped on every restart.
2. With `MONGO_URI` set and Mongo down, the process exits instead of serving; Railway would restart-loop it. That is the safe direction.

## 2. Prices and allowances against the catalog

Read live from `shared/commercial/catalog.js` (`CATALOG_VERSION 2027-01-02.1`, base currency INR, minor units ÷100) through `priceFor()`:

| Plan | ₹/month | $/month | LLM calls | STT | Max input chars | Status |
| --- | --- | --- | --- | --- | --- | --- |
| free | 0 | 0 | 40 | 1,800 s (30 min) | 80,000 | released |
| byok | 200 | 4 | 0 (own keys) | 0 | 200,000 | proposed-launch |
| student | 1,000 | 12 | 700 | 18,000 s (300 min) | 200,000 | proposed-launch |
| pro | 2,000 | 22 | 2,000 | 54,000 s (900 min) | 320,000 | proposed-launch |

Annual = 10× monthly, matching `ANNUAL_FREE_MONTHS = 2`. Legacy aliases `max → pro`, `basic → byok`. Pro trial: 7 days, 120 calls, 3,600 s, no card.

**Enforcement is real, not decorative.** `backend/src/plans.js` builds `PLAN_LIMITS` from `PLANS[].allowances` and `backend/src/middleware/meter.js` reserves against `limitFor(plan)` — `reserveLlmUsage` / `reserveSttUsage` — answering **402 `limit_reached`** (`meter.js:95,157`) plus a 413 path for `maxInputChars` (`meter.js:134-139`). `meter.js` is imported by the auth, billing, commercial and transcribe routes. So the user's stated Pro figures (2,000 calls, 54,000 STT seconds, ₹2,000/month) are confirmed in both the source of truth and the metering path.

### 2.1 Scan of every currency figure

258 monetary mentions across the repo (`/tmp/pricecheck.mjs`, patterns for ₹ / Rs / $ / € / USD / INR, catalog itself excluded):

| Surface | Figures not in the catalog's plan-price set |
| --- | --- |
| `public/pricing.html` | **0** — ₹0, ₹200, ₹1,000, ₹2,000 and "40 AI units, 30 minutes", "700 … 300 minutes", "2,000 … 900 minutes" all match |
| `public/landing.html`, `README.md`, `CHANGELOG.md` | **0** |
| `docs/ENTITLEMENTS.md` | **0** (and pinned to the catalog by `shared/commercial/entitlementsDoc.test.js`) |
| `docs/COMMERCIAL_PRICING.md` | **10** — lines 65, 67, 85, 86, 88, 117 still carry the pre-catalog USD hypotheses ($8–12 Pro, $5–7 BYOK Pro, $20–30/seat Team) and lines 72–73, 87 carry channel math ($0.025/credit, $1.25, $2.50, $5–25 packs) |
| `public/investors.html` | **1** — line 85 repeats "Pro tier hypothesis ($8–12/mo, untested)" |
| `docs/MANAGED_VS_BYOK.md` | **1** — line 25 "$5k–20k/month of inference spend" (an infrastructure estimate, not a plan price) |
| `docs/internal/BUSINESS_MARKETING_ARCHIVE.md` | **54** — archived research: competitor prices, investor-batch fees, old hypotheses; internal only |

`docs/COMMERCIAL_PRICING.md:17-20` (the rupee table) **does** match the catalog, and `src/cost.js` is provider token rates for the BYOK burn gauge with an explicit "MUST NOT be used for billing" header — not plan prices, so no conflict there.

The stale USD block is a **pricing decision** (it would assert a US launch price), so I did not change it. Owner call: either restate lines 65–88 against the catalog's `USD` table ($4 / $12 / $22) or relabel them explicitly as superseded.

### 2.2 The one stale figure I could fix without an owner decision — and did

`src/Account.jsx:9-12` held a hand-typed fallback ceiling of **`llmCalls: 100000`, `sttSeconds: 30000 * 60`** for `pro` and `max` — the exact pre-correction F-02 numbers, 50× the enforced Pro allowance, shown whenever `auth.limits` was absent. It is now derived from the catalog:

```js
const FALLBACK = Object.freeze(Object.fromEntries(Object.entries(PLANS).map(([id, plan]) => [
  id, Object.freeze({ llmCalls: plan.allowances.llmCalls, sttSeconds: plan.allowances.sttSeconds }),
])))
const limits = auth?.limits || FALLBACK[normalizePlanId(auth?.plan)] || FALLBACK.free
```

`normalizePlanId` maps the legacy `max` to `pro` and returns `null` for anything unknown, so an unexpected plan id falls to free rather than inventing a ceiling. Covered by `src/Account.fallback.test.js` (3 tests): the source must not contain the old literals, every server-reachable plan id resolves to the enforced allowance (`pro`/`max` → 2,000 / 54,000; `student` → 700 / 18,000; `byok` → 0 / 0; unknown → 40 / 1,800), and `public/pricing.html` must keep stating 2,000 units / 900 minutes with no `100,000` anywhere.

Repo-wide re-scan for surviving `100,000` / `500 h` claims: only three hits remain, all correct — my explanatory comment above the new code, `docs/ENTITLEMENTS.md:79` documenting that the old caps were removed, and the audit's own correction notes.

## 3. Release and distribution claims

| Claim | Check | Result |
| --- | --- | --- |
| "v1.8.0 release page 404s" | `gh release view v1.8.0`, `git ls-remote --tags origin` | **Correct.** `gh` returns "release not found"; the only matching remote tag is `refs/tags/v1.7.0` (`e411dcff…`). Newest release is *MockMate Personal Preview 1.7.0 (UNSIGNED)*, 2026-12-03 |
| v1.8.0 exists as *source* | `package.json`, `mobile/package.json`, `release-metadata.json` | Both manifests say **1.8.0**; `release-metadata.json` records `sourceVersion 1.8.0` with published tag `v1.7.0`, commit `e411dcff…`, asset `MockMate-Personal-Preview-1.7.0-UNSIGNED.exe`, `manualUpdate: true`, `byokOnly: true` — consistent, not contradictory |
| Website coherence about the version | read `public/landing.html:104-118`, `public/download.html:81-88` | `landing.html:112` already states "Latest: v1.8.0 (source) · Published installer: v1.7.0" and `:118` states no v1.8.0 installer exists. Nothing to correct |
| "backend is 1.8.0 too" | `backend/package.json` | **No — `1.1.0`.** Independent versioning, so an "1.8.0 backend" statement would be wrong |
| "release automation is implemented" | `gh pr view 233 --json` | **PR #233 is an open draft** ("Automate verified release metadata and exact-commit Windows/Android/iOS candidates", base `main`, head `work/automate-release-sync`, MERGEABLE, +492/−126 over 39 files, incl. `.github/workflows/sync-release-metadata.yml`). It exists as a proposal; it is not merged and does not run on `main` |
| "mobile beta run succeeded" | `gh run view 53247260026 --json` | Run succeeded on branch `arena/b4b03e85-mockmate`, event `pull_request`: `verify` ✓, `ios-simulator` ✓, **`build` skipped** — i.e. no signed device artifact, which is exactly why it cannot be installed on a physical iPhone |
| published checksum text | `curl -L …/releases/download/v1.7.0/SHA256SUMS.txt` | **Not fetched.** GitHub answers with a 302 to `release-assets.githubusercontent.com`, outside this sandbox's allowed hosts, so the body was empty. `api.github.com` returned HTTP 200 for the same release tag, so the release exists; the asset bytes could not be independently hashed here |
| `verify:public-release` | `npm run verify:public-release` | Passes — *"against v1.7.0 (offline metadata; not live asset verification)"*; the script itself disclaims live asset checking |

## 4. Other stated numbers, checked

| Claim | How checked | Result |
| --- | --- | --- |
| "31 inline script blocks on 29 pages, 0 inline event attributes" | regex scan of all 37 `public/**/*.html`, markup only | **Reproduced exactly**, before and after step 3 |
| "259 deterministic scenarios across 16 workflows, 104 held-out" (landing, benchmark doc) | `node evals/benchmark/run.mjs` (dry run) + direct import of the two scenario files | **Confirmed**: dev 155 + held-out 104 = 259, 16 distinct `workflow` values; the runner printed `Benchmark dry run — no provider calls will be made`. `--live` was **not** run (it would spend provider money) |
| "nine standalone MIT skills" | count of `skills/*/SKILL.md` | **9** — arch-critique, behavioral-rehearsal, coding-practice, design-rehearsal, hld-rehearsal, professional-readiness, resume-gap, role-interview-kit, tech-communication |
| docs pages match their Markdown source | `node scripts/build-docs.mjs` then `git status` | Byte-identical regeneration (after the pager-placeholder fix) |
| "Your answer stays in this page and is not sent anywhere" (`public/hr-demo.html:25`) | grep for `fetch(` / `XMLHttpRequest` / `sendBeacon` / `WebSocket` / `new Image()` in that page | **True — 0 matches** in 92 lines. The only network-free privacy claim on the site checks out; no other public page claims data never leaves the device |
| repo is green at HEAD | `npx vitest run` | **310 files / 2,915 tests passed, 27 skipped, exit 0** |
| Node version | `node -v` vs `package.json` engines | Running **v22.22.3**; engines ask `>=24 <25`. The suite passes anyway, but the CI gate that matters is Node 24 — unverified here |

## 5. Not verified, and why

- **The live Railway `/ready`.** Its URL is not recorded anywhere in the repo and I have no credentials; a host guessed from a search index is not the deployment.
- **Signed installer bytes.** Asset host not reachable; no signing secrets exist here either way.
- **Anything needing a browser or device.** `docs/FRONTEND_STATIC_REVIEW_2027-01-02.md` §5.
- **The Electron app**, because `npm ci` had to run with `--ignore-scripts` and `node scripts/doctor.mjs` reports the electron binary missing (`electron/dist` never downloaded, `TypeError: fetch failed`). Pre-existing environment limit, not a code regression.
- **Real MongoDB behaviour** (`docs/PRIVACY_EXPORT_RETENTION_2027-01-02.md` §6).

## 6. Owner decisions this step surfaced

1. Whether a hosted/declared-hosted deployment should **refuse to start without `MONGO_URI`** (§1). Engineering can add that guard; it changes deploy behaviour, so it needs approval.
2. Restating or relabelling the stale USD hypotheses in `docs/COMMERCIAL_PRICING.md:65-88` and `public/investors.html:85` (§2.1).
3. Whether `docs/internal/BUSINESS_MARKETING_ARCHIVE.md` should keep pre-catalog prices in an internal file at all.
4. Whether `backend/package.json` (1.1.0) should track the app version for release traceability.
5. Publishing v1.8.0 (or keeping 1.7.0 published) and merging PR #233 — both release actions, neither done here.
