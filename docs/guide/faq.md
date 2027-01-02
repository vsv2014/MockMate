# Frequently asked questions

## Which platforms are publicly available?

The current public installer is an unsigned Windows x64 preview (see [current version](/download.html)). It requires your own provider keys and manual updates; Windows SmartScreen may warn or block it. macOS and Linux are source-only, mobile is a private beta, and the website is deployed independently. Details: [Get MockMate](getting-started.md).

## Do I need to pay for an AI provider?

Not necessarily. BYOK is the default: one free Gemini key plus a Deepgram key covers Solo, Live, and screen-solve. Managed AI (zero-setup, prepaid/metered) exists only on builds connected to a configured hosted backend. See [AI keys & models](ai-keys.md).

## Why did my answers suddenly become shorter?

Free tiers cap tokens per minute. After roughly 15 answers (or ~60k tokens), the budget saver switches the session to the fast tier with concise answers instead of failing at the limit. It is expected behaviour — watch for the notice next to the token gauge.

## Is local session recording included in the download?

No. Recording is Windows-first and was absent from the December 3 preview. Check release notes and capture/codec/packaging gates for the exact build. When present, media stays on-device and encrypted at rest. See [Live companion](live-companion.md).

## Does MockMate notify participants when recording?

No. MockMate does not send a recording notification to participants or the meeting service, and the app cannot verify participant consent. Tell everyone and obtain their agreement before recording.

## Can I use it in any interview?

Only in sessions that permit it. Use authorized capture and comply with meeting and assessment rules — never assume recording or assistance is permitted. See [Security & privacy](security-and-privacy.md).

## Where are my keys stored?

Desktop BYOK keys live on your device, encrypted at rest with OS secure storage, and are sent only to the issuing provider. Development keys go in an untracked `.env`; hosted Managed keys live server-side. Details: [AI keys & models](ai-keys.md).

## What is new in source but not in the installer?

Structured low-level design rehearsal merged after the December 3 preview, along with the v1.7.1 test candidate. The [changelog](../../CHANGELOG.md) and [validation record](../evidence/VALIDATION_STATUS.md) separate published, source-only, and pending-validation features.

## How do I report a problem?

Export redacted diagnostics from **Settings → Export logs**, then open an issue with your platform, build, and steps. Start with [Troubleshooting & diagnostics](troubleshooting.md).
