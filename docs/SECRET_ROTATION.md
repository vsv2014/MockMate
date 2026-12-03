# Secret rotation

[Hosted deployment](DEPLOY_BACKEND.md) · [Architecture and security boundaries](ARCHITECTURE.md#11-security-boundaries) · [Release process](RELEASE.md)

## JWT_SECRET (auth backend)

**Desktop (Electron fork):** secret lives in `userData/.jwt-secret` (mode 0600), injected as `JWT_SECRET` into the backend child.

**Rotate (invalidates all sessions):**
1. Quit MockMate.
2. Delete only `userData/.jwt-secret` for the affected installation. The directory varies by OS and app identity. [Desktop onboarding](../ONBOARDING.md)
3. Relaunch to generate a new secret. Existing local JWTs fail verification and local users must sign in again.

**Hosted backend:** replace `JWT_SECRET` in the host environment and restart every replica. Tokens signed with the old key fail once the old replicas are drained. Recover any still-affected accounts separately. A password reset increments that account’s `tokenVersion`. Ordinary device sign-out clears the client token.

## Password-reset tokens
- Stored as SHA-256 hashes with a 30-minute TTL. A successful reset clears the stored hash and expiry.
- Successful reset bumps `tokenVersion` (revokes prior JWTs).
- Never log full reset URLs in production (see `backend/src/mailer.js`).

## Managed runtime keys

Keep Managed AI provider credentials on the hosted backend. For signed builds configured for
Managed AI, GitHub Actions uses the non-secret repository variable `MOCKMATE_API_BASE`
to package the HTTPS endpoint. Unsigned personal previews and signed builds without a hosted
endpoint use BYOK.

| Secret | Required for |
|---|---|
| `DEEPGRAM_API_KEY` | Hosted streaming and uploaded transcription |
| `GROQ_API_KEY` / `GEMINI_API_KEY` / `OPENAI_API_KEY` / … | At least one LLM for answers |

Set the replacement key in the host environment and roll the hosted service. Confirm the configured
route works in the target environment and revoke the previous key at the provider. Revoke a known
compromised key promptly. A server-side key rotation does not require a desktop release.

## Provider API keys (BYOK)
- Stored encrypted at rest in `userData/.env.enc` via Electron `safeStorage` (OS keychain) when available.
- When encryption is available, the app attempts to migrate legacy plaintext `userData/.env` to `.env.enc` and removes the plaintext file after a successful encrypted write.
- Headless / no-keychain environments fall back to `userData/.env` mode `0600`.
- Rotate by replacing keys in Settings; old keys remain valid at the provider until revoked in that provider’s console.
- The local BYOK service sends credentials to the configured provider. Hosted Managed AI uses its own server-side credentials.
- Connected-source OAuth credentials use a separate desktop vault. The connector gateway requires OS-backed encryption and rejects Electron's `basic_text` backend.

## Deepgram (local vs production)

- Local Electron can request a short-lived Deepgram grant. When the caller permits loopback fallback and grant minting returns 401/403, it can use its locally configured project API key on the WebSocket.
- Hosted clients receive a short-lived MockMate gateway ticket. The hosted backend owns the upstream Deepgram connection. [Managed usage and billing](DEPLOY_BACKEND.md#managed-usage-and-billing)
- Opt out of local fallback: `MOCKMATE_DEEPGRAM_KEY_FALLBACK=0`.
- Hosted Managed AI keeps `DEEPGRAM_API_KEY` and LLM keys only in the backend environment.
- Rotate hosted keys in the provider and deployment environment; no desktop rebuild is required.
