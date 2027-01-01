# Track B — Connected account OAuth, selected-source synchronization and ARCH graph

GitHub, Google Drive and Google Calendar connectors are in the desktop source. PRs #174 and #175 merged the stricter credential-storage and session-ownership behavior into `main`. Real OAuth consents and packaged keyring acceptance remain open. [Exact PR heads and acceptance](PR_REVIEW_SEQUENCE_2026-12-02.md) · [Release evidence](evidence/VALIDATION_STATUS.md)

## Architecture and trust boundary

- Electron main owns the OAuth flow, source network calls and OS-encrypted `connected-accounts.v1.bin` vault. It refuses connection setup when Electron `safeStorage` is unavailable; it never falls back to plaintext storage.
- Every connector IPC operation is restricted to the main trusted window and a signature-verified local MockMate JWT. The current session is additionally validated with the local account service (including revocation/token version). Hosted backend JWTs require a separate trusted hosted connector service and are **not supported** by this local gateway.
- The renderer receives sanitized account labels, source metadata, selected source text, provider error categories and never OAuth access/refresh tokens.
- Each connection is owned by the signed-in MockMate account. Switching account A/B cannot reuse A's vault, selected imported documents or pending OAuth flows.
- A provider grant can cover more resources than an individual selected source. Only user-approved source IDs are read/imported/synchronized by MockMate. This does **not** make broad OAuth scopes magically narrower.
- Automatic checks happen every 15 minutes only for sources separately opted in, never from the Live hint generation pipeline; Live mode pauses connector checks. Manual sync is available from Sources & ARCH. Imported source text is unselected for AI retrieval by default.
- Source updates are hash-verified, applied in place, preserve the same document/Kit scope, invalidate RAG embeddings, retain previous revision metadata and are acknowledged only after local persistence.

## Setup: GitHub

1. Create a GitHub OAuth App in GitHub Developer settings. Enable the **Device Authorization Flow**.
2. Enter that OAuth App's **Client ID**, not a token, in Sources & ARCH → GitHub → Authorize.
3. Open `https://github.com/login/device` and approve the one-time code.
4. Default permission is `read:user` (suitable for public repository materials). For private repositories, explicitly check the broad `repo` permission option before connecting. That OAuth permission extends beyond selected files: review it before authorizing.
5. In the connected GitHub account, enter a single `owner/repo` under Browse, then choose Markdown/text material to review and approve.
6. The selected source's revision/content is verified again before local import. Opt into source-specific sync only if wanted.
7. Disconnect removes local credentials/subscriptions. To revoke the OAuth App's upstream grant, use GitHub Settings → Applications → Authorized OAuth Apps.

## Setup: Google Drive and Google Calendar

1. Create a Google Cloud project and configure its OAuth consent screen, test users, application verification where required and the Drive/Calendar API enabled as appropriate.
2. Create a **Desktop app OAuth client**. Enter its Client ID and its generated desktop client secret if provided. Never commit the client configuration to source control.
3. Select Google Drive or Google Calendar in Sources & ARCH. A system-browser authorization window opens, using PKCE S256 and a short-lived `http://127.0.0.1:<random-port>/oauth/callback` receiver.
4. Google Drive requests `openid email profile` and `drive.readonly`. Calendar requests `openid email profile` and `calendar.events.readonly`. **These are broad upstream read-only scopes.** They may require Google verification for public use. MockMate does not secretly sync every file or event.
5. Choose an authenticated Google account, browse recent Docs/text files or upcoming events on the primary calendar, select one source, review content and approve local import.
6. Optional sync checks only that approved source ID. Disconnect removes its local credential. Revoke upstream access in Google Account → Security → Third-party connections if desired.

Google Drive support currently covers Google Docs exported as plain text and native text/plain files, not arbitrary scanned PDFs, Sheets or binary media. Google Calendar source selection currently browses the primary calendar. GitHub source selection targets Markdown/text files in a chosen repository. These supported types must be broadened only with explicit handling and tests.

## Setup: Google Drive via Composio (server-mediated)

Composio is a first-class connector provider (`composio`) in the same gateway, vault, preview/approval
ledger and sync machinery — but its trust boundary differs from the native flows:

- The shared Composio project key (`COMPOSIO_API_KEY`) and the Google Drive auth-config id
  (`COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID`) live **only in the MockMate backend environment**
  (`.env.example` / `backend/.env.example`). They are never sent to the renderer and never shipped in the
  installer. Optional: `COMPOSIO_GOOGLEDRIVE_TOOLKIT_VERSION` pins the Drive toolkit version; without it the
  adapter uses `dangerouslySkipVersionCheck` against latest.
- The Electron gateway (`electron/composio-adapter.cjs`) calls the account server's
  `/connectors/composio/*` routes with the signed-in user's JWT. The server derives the Composio `userId`
  from that JWT (request-supplied user ids are ignored) and executes only allowlisted read-only tools:
  `GOOGLEDRIVE_FIND_FILE`, `GOOGLEDRIVE_GET_FILE_METADATA`, `GOOGLEDRIVE_EXPORT_GOOGLE_WORKSPACE_FILE`
  (Docs → text/plain), `GOOGLEDRIVE_DOWNLOAD_FILE` (text files, staged URL, 250 KiB cap) and
  `GOOGLEDRIVE_GET_ABOUT` (identity label on verify). No other tool slug can execute through this adapter.
- **Connect** in Sources & ARCH → Connect provider → "Google Drive via Composio" opens Composio's hosted
  authorization page in the system browser. Polling records the connection in the same encrypted vault as
  `composio:<connectedAccountId>` with no local provider token (Composio owns the upstream grant). The
  accounts grid shows "Connected via Composio · read-only · server holds the Composio key" plus last-checked
  time; **Check access** re-verifies server-side and **Disconnect** best-effort revokes server-side before
  removing the local entry.
- The auth-config scopes are configured in the Composio dashboard, not by MockMate. Keep them read-only
  (Drive metadata/content reads needed by the tools above); the consent screen may still describe broader
  upstream access — MockMate only lists/imports individually approved documents, exactly like native Drive.
- Flow after connecting is identical to native Drive: browse, select a JD/project-notes document, deterministic
  preview (zero LLM/embedding calls), explicit approval, deduped reimport, optional per-source sync paused
  during Live. Saved packs load in Solo/Live from the local document store with zero connector calls.
- Without server env configuration the routes fail closed with 503 and the desktop shows "not configured";
  native GitHub/Google flows are unaffected.

Offline evidence: `backend/src/composioDrive.test.js` (fake SDK client: link/list/export/download/verify/
revoke, owner mismatch, error sanitization), `backend/src/routes/connectors.composio.test.js` (JWT-derived
userId, 503 fail-closed, validation), `electron/composio-adapter.test.js` (desktop transport sends no key or
userId), `electron/connector-composio.test.js` (gateway connect/list/read/verify/sync/disconnect, owner
isolation, Live pause), and `tests/connector-composio-flow.test.js` (JD + project-notes pack: connect →
deterministic preview → approval → deduped reimport → Solo grounding → Live-offline load with connector
network blocked and zero adapter calls). `npm run verify:composio-sdk` pins `@composio/core` 0.36.0 /
`@composio/client` 2.7.0 and imports the SDK under Node and Electron-node (CI). Real-account acceptance with a
dedicated Composio project + Google account remains required before claiming live compatibility — mocked
fixtures are not live-provider evidence.

## ARCH professional graph v2

Account-scoped, versioned graph built from professional goals, approved source revisions, verbatim evidence quotations, user-entered claims and user-recorded interview/project outcomes. Relations include `quoted_from`, `supported_by`, `claims`, `targets`, `observes` and `conflicts_with`. Conflicting claims are shown rather than silently reconciled; quotations absent from their current source are flagged as stale. It does not infer verified employment or skill achievements from untrusted prompts; it does not silently modify the résumé or Live answers.

**Not yet a complete autonomous professional state graph:** auto-ingestion of session feedback and job outcomes, reviewable cross-workflow recommendations, external provider verification, automated competency scoring and hosted multi-device synchronization are still future engineering work. These must not be described as implemented.

## Required acceptance before marking OAuth production-ready

- Real Windows packaged OAuth start/callback for both GitHub and Google with separately registered, user-consented clients.
- Two connected Google accounts and two GitHub accounts: switch, restart, reauthorize, refresh token, disconnect, revoke and verify account isolation.
- Source read selection, deterministic preview and approval; external source update -> one sync -> same local document ID -> RAG index invalidation -> revision history -> no duplicate.
- Network offline, OAuth denied, 401/403/429, expired token, callback timeout, storage-full and OS keychain unavailable; no credential loss or plaintext fallback.
- Delete Account securely removes encrypted connector vault entry, document imports and evidence graph; other MockMate accounts untouched.
- Sync remains paused throughout a 90-minute Live session and must not interfere with capture/answers.
- Packaged Windows CI plus physical installation, 100%/125%/150% display scaling and UI keyboard/accessibility checks.

No third-party client credentials are checked into the source tree. A working OAuth connection can only be completed after the user/maintainer registers the external application and consents on the provider's site.


## Connector backlog: Import JD from URL

- Read a canonical public posting from an official careers site, starting with Google,
  Amazon or Microsoft engineering roles in Hyderabad/Bengaluru when available.
- Deterministic extraction and preview with zero LLM calls; explicit approval before
  saving. Preserve canonical URL, source revision/content hash and account-scoped
  deduplication on retries/reimport.
- Bound fetch size/time and redirects, validate destination addresses, and reject
  private-network destinations. Fetch only outside Live; Live consumes saved context.
- Independently source and verify an accessible posting when implementing extraction.
  Use synthetic fixtures in CI and record the exact public URLs actually tested.
- Acceptance includes a dedicated account's JD + project-note pack, deterministic
  preview, confirmed import, duplicate-free reimport and Solo grounding. Saved Live
  context must remain usable with connector/provider network access blocked and zero
  connector calls. Compare setup time/grounding with copy-paste only when a real trial
  is available. This backlog entry does not claim URL import or real trials exist.

## OAuth callback regression evidence (2026-11-12)

The loopback callback fixture sends wrong ASCII, accented and astral-character states
through the real local HTTP server. Every invalid state must return HTTP 400 without
any provider request, leave the flow pending, and permit a subsequent valid callback
and account-isolated encrypted save. The prior character-length check threw
ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH for equal-length strings with different UTF-8 byte
lengths. The guard now compares byte lengths before timingSafeEqual.

Provider token/userinfo replies and safeStorage are fixtures. This verifies callback
control flow, not real OS encryption or packaged Google consent. Dedicated credentials
and Windows packaged acceptance are still required under the checklist above.

## Connector acceptance audit (2026-12-02)

The checkout began from `main` at `68869c6`. GitHub showed #174 and #175
open in draft with green Linux and Windows CI. Their secure-storage and token
lifecycle changes address separate parts of the flow. Physical acceptance
remains open. [Secure storage PR](https://github.com/vsv2014/MockMate/pull/174) ·
[OAuth lifecycle PR](https://github.com/vsv2014/MockMate/pull/175)

| Path | Confirmed gap and candidate behavior |
| --- | --- |
| Reviewed imports | Exact reimport could disable an existing auto-sync subscription. Changed source reimport created a second local document and subscription. The candidate preserves settings on an exact repeat, keeps a single import and document ID on changed reapproval, archives the prior revision, and requires renewed retrieval consent for that reapproval. Existing authorized auto-sync keeps the same retrieval selection. |
| Sync and acknowledgements | A pending SHA check could overwrite other imports or supersede a newer local revision. The candidate re-reads the ledger before writing, validates the source, delivery sequence and predecessor, ties failure reporting to the pending fingerprint, and retains a bounded history for an acknowledgement lost after local persistence. Provider reverts remain ordered even if the renderer already holds the returned content. A normal metadata quota failure restores the old document. |
| Consent and view lifecycle | A pending import or refresh could overtake a user leaving Sources or entering Live. The candidate checks commit eligibility after async verification, resets the auto-sync checkbox when a draft changes, and keeps stale browse/source replies out of the new draft. A source request already sent to its provider may complete. |
| Retrieval | Duo's no-ID lookup and other calls with an obsolete selected-ID list could use an excluded document. The common retrieval boundary checks current selection, account and Kit and aborts or skips indexing when a document is deselected. Lexical fallback checks the current rows. Explicitly confirmed index preparation remains available. |

`tests/connector-reviewed-flow.test.js` exercises a GitHub device flow,
source listing/read, preview/approval, exact reimport, Live pause gate, sync,
local apply/ack, late delivery, ack-loss recovery, and selected lexical retrieval.
It uses real gateway, ledger and document modules with fake provider responses,
test storage and simulated encryption. `src/lib/connectedSources.test.js` and
`src/lib/docs.test.js` cover delayed hashing, storage failure and retrieval consent.

```sh
npm test -- tests/connector-reviewed-flow.test.js src/lib/connectedSources.test.js src/lib/docs.test.js electron/connector-gateway.test.js
```

The next physical gate is the checklist above with dedicated consented accounts,
two external accounts per provider, a real keyring, and a packaged Windows build
matching the candidate. Test a saved JD and project note through Solo and a
practice Live session with the connector network blocked. Record actual
provider model and device configuration. Additional source types, hosted
connector identity, URL import, and Composio/Activepieces are separate work.
The audit leaves bounds on provider response buffering, cancellation of
in-flight network transfers, and power-loss recovery across both local storage
writes open. After more than eight unacknowledged predecessor revisions, use
explicit reapproval to reconcile a local revision that has fallen outside the
retained history.
