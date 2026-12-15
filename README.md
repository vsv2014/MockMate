# MockMate

MockMate is a desktop-first AI interview preparation and coaching app. Create an Interview Kit for a role, practice in Solo, review saved feedback, and use Live transcription and guidance in sessions where assistance is permitted. An Expo companion is in private beta.

## Get MockMate

The desktop source version is **1.7.0**. The latest published Windows preview is the unsigned **`v1.7.0`** prerelease, built from `e411dcf`. It uses an isolated app identity and user-data directory, requires your own provider keys, and upgrades by manual download. Its installer SHA-256 is `f49c50d8ce84dc23e74bfd14593691b912a22b9cdb38a629d2042dd3ef97c5aa`; verify the download against the release's `SHA256SUMS.txt`. [Windows preview](https://github.com/vsv2014/MockMate/releases/tag/v1.7.0) · [Release channels](docs/RELEASE.md)

GitHub Releases lists published builds. The validation record tracks which functions have been checked on each exact build, including outstanding Windows and macOS installer, audio, capture, and update tests. [All releases](https://github.com/vsv2014/MockMate/releases) · [Validation record](docs/evidence/VALIDATION_STATUS.md)

## What you can do

- **Prepare and practice.** Keep a résumé, job description, focus areas, and selected documents in a Kit. Practice with typed or voice answers in Solo, then review feedback in Sessions.
- **Run a Live session.** Use Ready Room to check setup, choose a microphone or system-audio source, and review capture permissions. Start capture only with consent and follow the session’s assessment rules. Screen capture and its privacy behavior depend on the platform and share mode. [Live verification](docs/STEALTH_BROWSER_MATRIX.md)
- **Use your own AI keys or Managed AI.** Configure BYOK in Settings. In **Live setup → More options**, choose a compatible model from a configured key and set **Full answer depth**. **Automatic** can use any configured answer provider. Managed AI is available in builds connected to a configured hosted backend. [Architecture](docs/ARCHITECTURE.md) · [Hosted setup](docs/DEPLOY_BACKEND.md)
- **Review source material.** Import selected local documents and reviewed material from supported desktop connectors. Document selection controls which material is used for retrieval. Packaged OAuth and keyring acceptance is tracked separately. [Connector guide](docs/TRACK_B_CONNECTED_ACCOUNTS_OAUTH.md) · [PR review](docs/PR_REVIEW_SEQUENCE_2026-12-02.md)
- **Prepare application materials.** Resume Studio supports role-specific edits and PDF, text, and LaTeX export. Jobs can pass a role description to an interview Kit or practice session. Referral drafts are available to copy.

The mobile beta supports hosted account flows, text practice, selected documents, and microphone uploads. See the mobile runbook for the setup and device acceptance still required. [Mobile beta](docs/MOBILE_BETA.md)

## Run from source

Use Node.js **24.x**. Install the desktop and backend dependencies from their lockfiles.

```bash
git clone https://github.com/vsv2014/MockMate.git
cd MockMate
npm ci
npm --prefix backend ci
npm run electron:dev
```

The workspace can boot without AI keys. Configure your provider in Settings or use `.env.example` as the template for an untracked development `.env` file. [Developer setup and checks](ONBOARDING.md)

## Documentation

- Learn where the code lives and how requests, storage, and IPC fit together. [Architecture](docs/ARCHITECTURE.md)
- Check the pending work and native release gates. [Roadmap](docs/ROADMAP.md) · [Release checklist](docs/RELEASE_CHECKLIST.md)
- Find testing, deployment, operations, and historical records. [Documentation index](docs/README.md) · [Changelog](CHANGELOG.md)

## License

MIT
