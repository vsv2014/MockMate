# Composio Google Drive connector — setup

This enables **Sources & ARCH → Google Drive via Composio**: connect a Google
account through Composio, then import individual Drive documents (e.g. a job
description and project notes) through the same preview → approve → sync flow
as the native connectors. Everything below is one-time server configuration;
end users only click **Connect**, approve Google sign-in in their browser, and
approve each document import.

## What you need

1. A [Composio](https://composio.dev) account/project (free tier is enough to
   evaluate).
2. A Google account to connect (use a dedicated test account first).
3. The MockMate backend environment — local fork or hosted
   (`backend/.env.example` lists the variable names).

No values go into the MockMate repository, the renderer, or the installer.
The desktop talks only to the MockMate backend; the backend holds the key.

## 1. Create the Composio project key

In the Composio dashboard open your project → **Settings → API Keys** and copy
the project API key. This is the shared server-side secret
(`COMPOSIO_API_KEY`).

## 2. Create a read-only Google Drive auth config

Dashboard → **Auth Configs → Create** → select **Google Drive**:

- Scheme: **OAuth 2.0**, Composio-managed credentials (simplest; consent shows
  “Composio”). White-label/custom Google OAuth app is optional later — see the
  Composio Google Drive toolkit guide if you want your own app name on consent.
- Scopes: request only what the connector executes:
  - `https://www.googleapis.com/auth/drive.readonly` — required to list file
    metadata **and** read/export selected Docs/text content.
    (`drive.metadata.readonly` alone cannot download content; the default full
    `drive` scope is broader than MockMate needs — don’t select it.)
  - `userinfo.email` if offered — used only to label the connected account.
- Create the config and copy its **auth config id**
  (`COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID`).

## 3. Configure the MockMate backend environment

Set both variables **on the backend only**, then restart the backend:

- **Hosted backend:** your hosting provider’s env/secret UI (see
  `backend/.env.example`).
- **Local desktop backend (packaged app):** the Electron app forks
  `backend/server.js` with `MOCKMATE_DATA_DIR=<userData>`; put the two lines in
  `<userData>/.env` (loaded at backend start), or set them as OS user
  environment variables before launching MockMate.
- **Dev:** export them in your shell or a repo-root `.env`, then start the
  backend/desktop as usual.

Optional: `COMPOSIO_GOOGLEDRIVE_TOOLKIT_VERSION=20261228_00` pins the Drive
toolkit version (format `YYYYMMDD_NN`); unset uses latest at runtime.

Verify from a shell that has the variables (dev checkouts):

```sh
npm run check:composio
```

It prints SET/MISSING per variable (never values), checks the SDK import, and
exits 0 only when both required values are present. No network calls.

## 4. Connect and import (desktop)

1. Sign in to MockMate (connectors require a signed-in account; guests stay
   local-only).
2. Open **Sources & ARCH** → **Connect provider** →
   **Google Drive via Composio** → **Connect Google Drive via Composio**.
   A browser window opens for Google sign-in/consent.
3. Return to MockMate: the account appears under Connected accounts as
   “Connected via Composio · read-only · server holds the Composio key” with a
   last-checked time. **Check access** re-verifies it.
4. In **Import one selected source**, choose “Google Drive via Composio”,
   browse, select one document (try a JD and a project-notes doc), review the
   deterministic preview (zero LLM calls), tick approval, and import.
   Re-importing the same revision is deduplicated. Enable “Allow AI retrieval”
   when you want Solo/Live to use it; saved documents still load in Live with
   the connector network blocked.

## Troubleshooting

- **“Composio connector is not configured on this server” (503):** env vars
  missing on the backend or backend not restarted after setting them.
- **Authorization failed / reconnect:** the Google grant expired or was
  revoked — Disconnect in MockMate, then Connect again. Revoking in Google
  Account settings also works; MockMate’s Disconnect best-effort revokes
  server-side too.
- **Polling stays pending:** the browser consent flow was not completed (or a
  different Google account authenticated than expected). Cancel and retry.
- **Only Docs/text files appear:** by design — Sheets, PDFs and binaries are
  not imported as text sources.

## Still to verify with real credentials

Offline fixtures cover the full wiring (see
`docs/TRACK_B_CONNECTED_ACCOUNTS_OAUTH.md`), but live compatibility — actual
tool argument/response shapes for your auth config’s scopes, the connect-link
hosted page, and a packaged desktop build — requires the dedicated-account run
above. Do not paste API keys or tokens into chat, issues, or commits.
