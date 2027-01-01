# Get MockMate

MockMate is a desktop-first AI workspace for interview preparation, practice, session review, and career tools. This page gets you from nothing to your first practice session.

> [!NOTE]
> The current public installer is the **v1.7.0 unsigned Windows x64 preview**. It uses your own AI provider keys (BYOK) and updates manually. The source in this repository is v1.7.1 — newer changes merged after the preview are not in that installer yet.

## Download the Windows preview

1. Open the [v1.7.0 release page](https://github.com/vsv2014/MockMate/releases/tag/v1.7.0).
2. Download `MockMate-Personal-Preview-1.7.0-UNSIGNED.exe`.
3. Verify the download against the published checksum:

```bash
# Windows PowerShell — compare the hash, then check SHA256SUMS.txt
Get-FileHash .\MockMate-Personal-Preview-1.7.0-UNSIGNED.exe -Algorithm SHA256
```

The expected SHA-256 is published in [SHA256SUMS.txt](https://github.com/vsv2014/MockMate/releases/download/v1.7.0/SHA256SUMS.txt). Only continue if the hashes match.

> [!WARNING]
> This preview is unsigned, so Windows SmartScreen may warn or block installation. Verify the checksum first, and only install if you trust the source. There is currently no public macOS or Linux installer.

## Platform availability

| Platform | Status |
| --- | --- |
| Windows x64 | Unsigned preview installer available |
| macOS | Source only — no public installer yet |
| Linux | Source only — no public installer yet |
| Web | The v1.7.1 web application is available; native installers are separate |
| Mobile | Private beta — see [Mobile companion](mobile-app.md) |

Availability is tracked in full on the [download page](/download.html) and in the [validation record](../evidence/VALIDATION_STATUS.md). CI success alone is never presented as physical-device acceptance.

## Add your AI keys

MockMate never ships provider keys in the app, the installer, or the repository. After installing:

1. Open **Settings → API keys** and add a key from a provider you use.
2. Run the connection test for the key — a passed probe makes that route preferred.
3. Pick a model depth (Fast, Balanced, or fullest) in Live setup when you go live.

One chat key is enough. The cheapest end-to-end setup is one free Gemini key plus a Deepgram key for voice. Full details: [AI keys & models](ai-keys.md).

## Run from source

Prefer to build it yourself? You need Node.js **24.x**, then install from the lockfiles:

```bash
git clone https://github.com/vsv2014/MockMate.git
cd MockMate
npm ci
npm --prefix backend ci
npm run electron:dev
```

The workspace can boot without AI keys. For development-only keys, copy [`.env.example`](../../.env.example) to an untracked project-root `.env`.

> [!TIP]
> New to the codebase? Start with [Your first Interview Kit](first-interview-kit.md) to learn the product loop, then [For developers](developers.md) for setup checks and code ownership.

## License

The public core in this repository is MIT-licensed. Commercial skill materials are distributed separately — see the [public-core / commercial boundary](../PUBLIC_CORE_COMMERCIAL_BOUNDARY.md).
