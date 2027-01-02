# Privacy: export, deletion coverage and retention

Date: 2027-01-02 · Branch: `arena/b749afa9-mockmate`
Scope: audit F-15, section T.5 ("privacy notice and data-retention enforcement in code; data export"), and step 2 of the 2027-01-02 brief.
Everything marked **verified** was read from this checkout or executed in it. Line references are to the commit named in each statement.

---

## 1. Export: what existed before

**Verified: there was no hosted data-export route at all.** `backend/src/routes/` contained no export surface for a user's own data; the only `/me/export` in the repository is `/api/partners/institutional/me/export` (`backend/src/routes/institutional.js:132`), which returns pilot-cohort rows for one partner tenant, not the account.

Client-side export existed only as:

| What it exports | Where | Limitation |
| --- | --- | --- |
| `mm-sessions` raw dump | `src/sessions/HistoryScreen.jsx:38` | Rendered only inside the History **error** branch; raw localStorage bytes |
| Report/transcript text | per-screen downloads (Career, Duo, Connected Sources, AgentCall draft) | one artefact at a time |
| Recordings | `electron/recording-export.cjs` | user-chosen path, media only |
| Diagnostics bundle | Settings | redacted operational logs, not user content |

So a user could not obtain a copy of their hosted profile, hosted sessions, hosted documents, usage or billing records — and on a second device could not export anything at all.

## 2. Export: what exists now

`backend/src/routes/me.export.js`, mounted in `backend/server.js` next to `/me`:

| Route | Contents | Bound |
| --- | --- | --- |
| `GET /me/export` | profile (incl. résumé text), plan/usage summary, section manifest, per-store counts, `localOnly` list | one request |
| `GET /me/export/sessions` | full transcripts, notes, score, timestamps | `before` cursor, ≤100/request |
| `GET /me/export/documents` | document text | `before` cursor, ≤20/request |
| `GET /me/export/companion` | companion snapshots | ≤50 rows; `codeHash` never returned |
| `GET /me/export/commercial` | growth/referral/financial ledger rows owned by the account | `skip` cursor, ≤100/request |
| `GET /me/export/usage` | metered `llmCalls`/`sttSeconds` per calendar month | ≤24 periods |

Design points that are load-bearing, not cosmetic:

- **Paged, never a whole-account blob.** A Pro account can hold hundreds of sessions with 200 turns each; an unbounded export would exhaust the process, so `nextBefore`/`nextSkip` cursors are the contract.
- **`Cache-Control: no-store`** on every section.
- **Manifest honesty.** The response names the stores it cannot cover (`localOnly`: desktop/web session history, saved jobs, live checkpoints, solo drafts, interview kits, local document index, career draft, BYOK keys, local recordings) because they are not on this server. An export must not be mistaken for the whole account.
- **File-mode deployments** return `available: false` / `code: export_store_unavailable` for hosted sections instead of pretending.

Client side: `src/lib/accountExport.js` walks the cursors, merges the device-side stores through the account-scoped readers (so it cannot read another account's rows), and `src/Account.jsx` adds **Export my data (JSON)**. Provider keys (`safeStorage`) and recording media are deliberately excluded — a Downloads-file JSON blob is the wrong custody for a billing-bearing credential, and media export stays an explicit user-chosen path.

**Verified:** `npx vitest run backend/src/routes/me.export.test.js src/lib/accountExport.test.js` → **18 passed** (11 route + 7 client). The route tests assert owner scoping (`{ user: req.userId }`), cursor behaviour, malformed-cursor tolerance, 503 fail-closed, no `codeHash`, and that no `passwordHash`/token field appears in the body.

## 3. Deletion coverage

| Store | Deleted by `DELETE /me`? | Verified where |
| --- | --- | --- |
| `User`, `Usage`, `SttTicket`, stream-registry claims | yes (both backends) | `backend/src/store.js` `deleteUser` |
| `Session`, `Document`, `LiveCompanion` | yes, one Mongo transaction | `backend/src/routes/me.js`, `me.delete.test.js` |
| Partner rows (entitlements, reservations, AgentCall, connectors, institutional) | yes, `partnerStore.purgeUser` | `me.js` + `partnerStore.test.js` |
| **`CommercialRecord` (growth/referral)** | **now yes — was: Mongo no, file yes** | see §3.1 |
| Local scoped localStorage (all stores incl. history, profile, saved jobs, checkpoint, kits) | yes, `purgeScopedStorage` after the server call succeeds | `src/auth/api.js:295`, `accountScope.js:94` |
| Desktop SQLite history + import receipts | yes (`sqliteRequest('purge')`), fail-closed before the server call | `src/auth/api.js` |
| Local recordings + wrapped scope key | yes, `account-delete-begin` first | `src/auth/api.js` |
| BYOK provider keys / connector vault | yes (`connectors.request({ op:'purge' })`) | `src/auth/api.js` |

### 3.1 The defect found and fixed

`deleteCommercialRecordsForUser` existed in **both** store backends with a comment stating growth and referral data are deleted with the account, and **no route ever called it**. The Mongo `deleteUser` removed `User`, `Usage`, `SttTicket` and stream-registry claims only; the file backend filtered those rows inline. Net effect on Railway: after "delete my account", non-financial `CommercialRecord` rows (`signup`, `activation`, `referral_profile`, …) stayed in the database, and file mode behaved differently from Mongo mode.

Fix: one shared carve-out (`commercialSurvivesDeletion` / `commercialDeletionFilter` in `backend/src/store.js`) used by both backends, and the purge wired into the Mongo `deleteUser` so every caller gets it. Financial kinds (`revenue`, `commission`, `refund`, `credit_purchase`, `subscription`) are still retained pseudonymised — that is the existing documented carve-out awaiting the owner's retention decision (§5).

**Verified:**
- `npx vitest run backend/src/store.deletion.test.js` → **4 passed**, including a parity test that compares the Mongo query against the file predicate row by row.
- Red/green check on that parity test: with the financial carve-out removed from the shared filter, the same command reports **1 failed, 3 passed**; restoring it returns to 4 passed. The guard bites.
- `npx vitest run backend/src/routes/me.delete.test.js backend/src/store.release.test.js` → **19 passed**.
- The two real-Mongo cases added to `backend/src/store.mongo.integration.test.js` were **skipped here** (23 skipped: `MOCKMATE_MONGO_INTEGRATION_URI` is unset and no Mongo instance is reachable). They are not claimed as passing.

## 4. Retention: enforced in code, or only stated

| Rule | Enforced in code? | Verified location |
| --- | --- | --- |
| Live companion rows expire | **yes** — TTL index `expireAfterSeconds: 0` on `expiresAt`, and `LiveCompanion.createIndexes()` runs at boot | `backend/src/models/LiveCompanion.js:35`, `backend/server.js` |
| Managed-STT tickets expire | **yes** — TTL index on `expiresAt` | `backend/src/store.js` (`sttTicketSchema.index`) |
| STT stream leases reconcile/stale-release | **yes** — startup pass + watchdog (`USAGE_LEASE_RECONCILE_MS`) | `backend/server.js` |
| Desktop local history: 90 days, newest 60 rows | **yes**, pruned on read | `src/history.js:16-18` |
| Solo draft: 24 h | **yes**, dropped on read | `src/history.js:17,76` |
| Live checkpoint: 12 h | **yes**, dropped on read | `src/lib/liveCheckpoint.js:10` |
| Local recordings: 7/30/90 days or keep-until-deleted | **yes**, periodic sweep deletes only `days`-mode expired, non-recording manifests | `electron/recording-store.cjs` `cleanupExpiredInternal`, `shared/policy/recording.js` |
| Mobile practice clips: fixed retention | **yes**, policy helper is fail-closed (invalid ⇒ expired) | `shared/policy/recording.js` |
| **Hosted `Session` / `Document` / `User.resume`** | **no expiry at all** — kept until the user deletes them or the account | no TTL in `backend/src/models/*.js`; only `MAX_SESSIONS_PER_USER = 500` caps count |
| **Hosted `CommercialRecord` financial rows** | **no expiry**, retained by design pending the owner's policy | `backend/src/store.js` carve-out comment |
| Partner `AgentCall` transcripts | provider-side retention declared (`transcript_retention_hours: 1`) with an explicit note not to claim zero retention | `backend/src/partners/agentCallTransport.js:40` |
| Atlas/Railway backups | **not enabled** — ₹0 constraint; export-only runbook | `docs/BACKUP_RESTORE_RUNBOOK.md` |

**Answer to the question asked:** retention is enforced where the data is ephemeral (companion rows, STT tickets, drafts, checkpoints, local recordings) and **absent where the data is the user's own content**: hosted sessions, hosted documents and the résumé field have no retention rule in code, and there is no written period to enforce. Nothing in `public/` promises a retention period — `public/trust.html:60` explicitly refuses compliance claims ("legal docs (privacy/terms) are drafts for qualified counsel"), so no public page overclaims today. The gap is a missing rule, not a false claim.

I did **not** choose a retention period. Picking one (e.g. "hosted sessions expire after N months") sets a privacy policy and a product promise, and the financial-row carve-out is tied to the unapproved retention/legal policy. Both are owner decisions (§5). What engineering can and did do is make the *absence* explicit where a user would otherwise assume otherwise: the export manifest carries `retentionNote` stating hosted content has no automatic expiry.

## 5. Left for the owner (no engineering work unblocks these)

1. **Retention period for hosted content** — sessions, documents, résumé text. Needs a number and a legal read; then a TTL/index or a sweep job plus a deletion test.
2. **Financial ledger rows** — how long to keep `revenue`/`commission`/`refund`/`credit_purchase`/`subscription` rows after deletion, and who authorises that retention (GST/book-keeping periods pull the other way).
3. **Privacy notice, terms, refund and cancellation policy** — audit P1-17. Requires counsel; engineering cannot publish it.
4. **Backups** — Atlas/Railway backups are paid, so the ₹0 rule currently means "no backup" (audit P0-2). The runbook describes the export-only path.
5. **Provider test-mode runs** (Razorpay/Stripe) — need the owner's test credentials; none requested, none stored.
6. **Deletion for the local-only stores** — once step 1's syncs exist, account deletion and export must cover them too; that work is gated on the T.1 storage answers (offline cache, transient capture, BYOK keys), so it is not implementable now.

## 6. Not verified in this step

- **No real MongoDB.** Every Mongo-mode statement above is code-reading plus mocked unit tests. No TTL expiry, transaction or index behaviour was executed.
- **No browser or device run.** The `Export my data` button in `src/Account.jsx` was checked by `npx vite build` (succeeded) and by the unit tests of the module it calls; it was **not** clicked in a running app, and no file was downloaded here.
- **No e2e privacy drill**: sign-up → practice → export → delete → re-check collections remains unrun, because it needs a real Mongo and a real deployment.
