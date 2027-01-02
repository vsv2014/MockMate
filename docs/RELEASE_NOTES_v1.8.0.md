# MockMate 1.8.0 — candidate release notes (draft, not published)

**Status: draft.** No v1.8.0 tag, release, installer or checksum exists yet. These notes
describe the source at `package.json` version 1.8.0 and must not be published or linked
until an artifact is actually built and verified. Do not add `v1.8.0` links to
`public/download.html`, `public/landing.html`, `public/dashboard.html` or
`release-metadata.json` before then — `npm run verify:public-release` is what keeps those
surfaces pointing at the real published release.

## Distribution status (fill in at publish time)

| Field | Value |
| --- | --- |
| Path taken | ☐ signed stable (`release.yml`) ☐ unsigned public preview (`unsigned-public.yml`) |
| Tag | `v1.8.0` |
| Source commit | _record the exact commit the workflow built from_ |
| Installer | `MockMate-Setup-1.8.0.exe` (signed) or `MockMate-Personal-Preview-1.8.0-UNSIGNED.exe` |
| SHA-256 | _record from the run_ |
| CI run | _link the workflow run URL_ |
| Authenticode | _signed: publisher subject and `Status=Valid`; unsigned: `NotSigned` by design_ |
| Update feed | signed path publishes `latest.yml` + blockmap and marks the release **Latest**; the unsigned path publishes neither |

## Changes in this source version

- **Languages and content.** Hinglish interview language across desktop, web and mobile; company name becomes a speech keyterm. Solo score progress and common HR starter questions on desktop/web.
- **Accounts and sessions.** Sign-out now revokes every token for the account (all devices); refresh tokens end at a 30-day absolute lifetime; Google sign-in exchanges a single-use 60-second code instead of carrying a session token through a redirect.
- **Billing integrity.** Account deletion cancels open Razorpay subscriptions before any data is removed, fail-closed and retry-safe. Stripe webhook deliveries are deduplicated by event ID with a processing lease. Unattributed captures emit `UNATTRIBUTED` log lines with a reconciliation runbook (`docs/PAYMENT_RECONCILIATION.md`).
- **Privacy — export.** `GET /me/export` plus cursor-paged `sessions`/`documents`/`companion`/`commercial`/`usage` sections, and **Account → Export my data (JSON)** in the app, which merges hosted rows with this device's stores. Provider keys and recording media are excluded by design.
- **Privacy — deletion.** Account deletion now removes the account's non-financial commercial rows on MongoDB as well as in file mode; financial ledger kinds are retained pseudonymised pending the owner's retention decision.
- **Plan display.** The account screen's usage fallback is derived from `shared/commercial/catalog.js`, so it can no longer show a ceiling different from what the server meters.
- **Website.** Skip links on 18 more pages, 19 decorative icons hidden from assistive technology, the closed mobile docs drawer taken out of the tab order with Escape support, and no destination-less anchors in the generated pager. New `scripts/public-pages.test.js` asserts all of it. Security headers are enforced; CSP remains Report-Only because 31 inline script blocks across 29 pages must move out first, which needs a browser to verify.

## Explicitly not claimed

No verified subscribers, revenue, partner pilots or testimonials. No compliance certification.
Physical Windows/macOS install, upgrade and rollback acceptance, share-preview behaviour on
Zoom/Meet/Teams, real-provider answer quality and hosted-service verification are **not**
certified by these source tests. Local recording stays encrypted, on-device, with no
participant notification — tell everyone and get agreement before recording.

## Evidence

Local and CI results for this candidate: [evidence/v1.8.0.md](evidence/v1.8.0.md) ·
[Validation status](evidence/VALIDATION_STATUS.md) · [Release checklist](RELEASE_CHECKLIST.md) ·
[Signed release procedure](../SIGNING.md) · [Release sequence](RELEASE.md#release-sequence)
