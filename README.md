<p align="center">
  <img src="public/icon.svg" alt="MockMate logo" width="112" height="112">
</p>

# MockMate

**Prepare with context. Improve with evidence.**

MockMate is a desktop-first AI workspace for interview preparation, practice, session review and career tools. Organize a role-specific Interview Kit, rehearse with grounded questions, review feedback on your actual answers, and use Live transcription and guidance only in sessions that permit it.

[Official website](https://mock-mate-theta-nine.vercel.app/landing.html) · [Documentation](docs/README.md) · [Release evidence](docs/evidence/VALIDATION_STATUS.md) · [Report an issue](https://github.com/vsv2014/MockMate/issues)

## Get MockMate

<!-- BEGIN GENERATED: product-release -->
**[Download the v1.7.0 Windows preview](https://github.com/vsv2014/MockMate/releases/tag/v1.7.0)** · [Installer](https://github.com/vsv2014/MockMate/releases/download/v1.7.0/MockMate-Personal-Preview-1.7.0-UNSIGNED.exe) · [SHA-256 checksums](https://github.com/vsv2014/MockMate/releases/download/v1.7.0/SHA256SUMS.txt)

Published 2026-12-03 from `e411dcf` · channel: unsigned Windows x64 preview · BYOK-only · manual updates. Windows SmartScreen may warn or block it. Verify the checksum before installing. There is no current public macOS or Linux installer. The source manifest version is 1.8.0; changes merged after this preview are not included in its installer.
<!-- END GENERATED: product-release -->

<!-- BEGIN GENERATED: release-status -->
**v1.8.0 source — not publicly released.** The public desktop release remains v1.7.0. A physical iPhone requires Apple signing/provisioning. [Builds](https://github.com/vsv2014/MockMate/actions)

_Generated from `release-metadata.json` by `scripts/release-metadata.mjs` — do not edit between markers. Run `npm run release:write`; CI (`npm run release:check`) fails on drift._
<!-- END GENERATED: release-status -->

GitHub Releases lists published builds. The validation record tracks which functions have been checked on each exact build, including outstanding Windows and macOS installer, audio, capture, and update tests. [All releases](https://github.com/vsv2014/MockMate/releases) · [Validation record](docs/evidence/VALIDATION_STATUS.md)

## What you can do

- **Prepare and practice.** Keep a résumé, job description, focus areas, and selected documents in a Kit. Practice with typed or voice answers in Solo, then review feedback in Sessions.
- **Run a Live session.** Use Ready Room to check setup, choose a microphone or system-audio source, and review capture permissions. Start capture only with consent and follow the session’s assessment rules. Screen capture and its privacy behavior depend on the platform and share mode. Local session recording is a separate, Windows-first feature—not included in the December 3 preview. Check exact release notes and validation. MockMate does not send an automatic recording notification; tell everyone and obtain their agreement before recording. [Live verification](docs/STEALTH_BROWSER_MATRIX.md) · [Recording scope and release gates](docs/LOCAL_SESSION_RECORDING.md)
- **Use your own AI keys or Managed AI.** Configure BYOK in **Settings → API keys** ([where keys go](#ai-keys-where-they-go)). In **Live setup → More options**, choose a compatible model from a configured key and set **Full answer depth**. **Automatic** can use any configured answer provider. Managed AI is available in builds connected to a configured hosted backend. [Architecture](docs/ARCHITECTURE.md) · [Hosted setup](docs/DEPLOY_BACKEND.md)
- **Review source material.** Import selected local documents and reviewed material from supported desktop connectors. Document selection controls which material is used for retrieval. Packaged OAuth and keyring acceptance is tracked separately. [Connector guide](docs/TRACK_B_CONNECTED_ACCOUNTS_OAUTH.md)
- **Prepare application materials.** Resume Studio supports role-specific edits and PDF, text, and LaTeX export. Jobs can pass a role description to an interview Kit or practice session. Referral drafts are available to copy.
- **Take your data with you.** **Account → Export my data (JSON)** returns the hosted profile, practice sessions with transcripts, documents, live-companion snapshots, ledger rows and metered usage, merged with this device's history, saved jobs, kits and drafts. Provider keys and local recording media are excluded deliberately: an export file is the wrong custody for a billing-bearing credential, and media export stays an explicit user-chosen path. [Security & privacy](docs/guide/security-and-privacy.md)

**Availability matters:**

| Capability | Status |
| --- | --- |
| Interview Kits, Solo, Live, local History, Resume Studio, Jobs and selected documents | Included in the Windows preview; physical device checks still open |
| Structured low-level design rehearsal | Merged into source after the December 3 preview ([PR #185](https://github.com/vsv2014/MockMate/pull/185)); not included in the December 3 installer |
| Managed AI and connected accounts | Configuration, authorization and native/hosted verification dependent; the public preview is BYOK-only |
| Local session recording | Source-only, Windows-first; not in the v1.7.0 installer. Windows capture, codecs, packaging and FFmpeg licensing gates remain open |
| Mobile companion | Private beta; no general store release |
| Agent Skills (9 standalone skills) | Each verified locally (validator, packaging pipeline, install lifecycle + security audit on Claude Code, Codex, and Cursor); GitHub-sourced install activates once pushed to the default branch |

See the [mobile runbook](docs/MOBILE_BETA.md) and [validation status](docs/evidence/VALIDATION_STATUS.md). Do not use CI success as proof of physical-device acceptance.

## AI keys: where they go

MockMate never ships provider keys in the app, installer, or repository. Where a key belongs depends on how you run it — a key in the wrong place has no effect:

| You are… | Put keys here |
| --- | --- |
| Using the desktop app (BYOK) | **Settings → API keys** on your own device. Keys are encrypted at rest with OS secure storage and are sent only to the provider that issued them. |
| Running from source (development) | An untracked project-root `.env` copied from [`.env.example`](.env.example). The dev server, local backend, and Electron all read it on launch, so you never re-enter keys through the UI while developing. |
| Hosting Managed AI for other people | Server-side environment variables only — the backend's `.env` plus your hosting provider's env settings for the `api/` functions. See [Hosted setup](docs/DEPLOY_BACKEND.md). End users of your deployment never see these keys. |

### Which keys

One chat key is enough. A key works only with the provider that issued it, and you do not need a key per model — model choice is automatic and follows each key's live catalog.

| Key (env var) | Provider | Models it unlocks (subject to the key's access) |
| --- | --- | --- |
| `OPENAI_API_KEY` | OpenAI | GPT-6 Luna (fast), GPT-6.2 Sol (balanced), GPT-6.3 Astra (maximum) |
| `ANTHROPIC_API_KEY` | Anthropic | Claude Haiku 5.5 (fast), Sonnet 5.5 (balanced), Opus 5.5 and Fable 5.2 (maximum) |
| `GEMINI_API_KEY` | Google Gemini | Gemini 3.5 Flash-Lite (fast), Gemini 3.6 / 3.8 Flash (balanced/quality); free tier available |
| `GROQ_API_KEY` | Groq | GPT-OSS 120B |
| `CEREBRAS_API_KEY` | Cerebras | GPT-OSS 120B |
| `OPENROUTER_API_KEY` | OpenRouter | Multi-model gateway (defaults to `anthropic/claude-sonnet-5.5`) |
| `DEEPGRAM_API_KEY` | Deepgram | Live voice transcription. Separate from chat keys; Managed plans include voice minutes |
| `LLM_API_KEY` + `LLM_BASE_URL` + `LLM_MODEL` | Any custom OpenAI-compatible endpoint | Your endpoint and model (development/server configuration) |

Cheapest end-to-end setup: one free Gemini key plus a Deepgram key covers Solo, Live, and screen-solve. **BYOK is the default model** — your key, your provider bill, your contracts. The hosted managed tier exists for zero-setup convenience and is prepaid/metered; it must never be fed pooled free-tier keys (provider terms ban key transfer and limit circumvention). Rationale and guardrails: [Managed SaaS vs BYOK](docs/MANAGED_VS_BYOK.md). Per-model env overrides (`OPENAI_MODEL`, `ANTHROPIC_SONNET_MODEL`, …) exist for server/development environments and are listed with comments in [`.env.example`](.env.example); desktop users use the model picker instead.

### How Automatic chooses — and why answers can feel slow

- **Automatic** (balanced depth) leads Live answers with the strongest balanced route your keys can serve — GPT-6.2 Sol → Claude Sonnet 5.5 → Gemini 3.8 Flash order, verified routes first — with fast tiers as automatic failover, one candidate per key. Among routes with equal standing, the one with the best *measured* time-to-first-token wins, so answers stay rapid as providers drift. Providers' own rate-limit headers are tracked too: a route whose last response reported no quota headroom left in its window is skipped *before* it can 429, until the window resets. **Settings → API keys** shows the current fast and strong picks. Background calls (Solo practice, screen repairs) still try fast tiers first.
- **Built to survive a 1-hour free-tier session.** Answer depth trades speed for quality: **Fast** keeps the lowest-latency tiers; **Balanced** (default) uses strong routes for Live answers; the **fullest depth** targets maximum tiers (GPT-6.3 Astra, Claude Fable 5.2) — slowest and most expensive by design. Because free tiers cap tokens *per minute*, long sessions step down automatically instead of dying at the limit: after ~15 answers (or ~60k tokens) the in-app **budget saver** switches the rest of the session to the fast tier with concise answers (watch for the notice next to the token gauge) — free daily caps can be as low as ~20 requests/day on some models, and limits are per project, so a second key from the same project does not add quota, retained conversation history shrinks as the session grows so each request stays small, and if every provider reports rate-limit/quota exhaustion the server retries once with a smaller fast request before giving up. Live answers previously dropped to flash-tier models for behavioral/intro questions under Balanced — free models wrote most answers even with a paid key saved — while also failing hard at the limit. Strong first, frugal when the budget demands it.
- **Pinning wins.** A provider/model chosen in Live setup → More options is used for every question; Automatic only applies when you leave it unpinned.
- **Test new keys.** After saving a key, run its connection test in Settings. A passed blocking + streaming probe proves the key can serve its models and makes that route preferred.
- **Models follow the key.** If your key cannot access the newest model, Automatic uses the newest one it can serve, and retired models are dropped automatically. Nothing to reconfigure when models rotate.
- **Every added key joins failover.** Add a second provider as a backup, but if answers feel slow, removing a key you don't want tried — or pinning a provider — helps more than adding keys.

## Install in your AI agent

Standalone skills run on your agent's own model — no MockMate Desktop or account required. <!-- generated:skills-count-word -->Nine<!-- /generated:skills-count-word --> skills cover the preparation line: low-level and high-level design rehearsal, role-specific kits, coding practice, architecture critique, behavioral rehearsal, resume gap analysis, technical communication, and professional readiness:

<!-- BEGIN GENERATED: skills-index -->
_Generated by `scripts/generate-docs-facts.mjs` — do not edit between markers. Run `npm run docs:generate` after structural changes; CI (`verify:docs`) fails on drift._

**9 public skills:** `mockmate-arch-critique`, `mockmate-behavioral-rehearsal`, `mockmate-coding-practice`, `mockmate-design-rehearsal`, `mockmate-hld-rehearsal`, `mockmate-professional-readiness`, `mockmate-resume-gap`, `mockmate-role-interview-kit`, `mockmate-tech-communication`
<!-- END GENERATED: skills-index -->

```bash
npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal
```

The example above installs the starter skill: a structured low-level design rehearsal (clarify → initial design → changed requirement → evidence-grounded scorecard). Swap the `--skill` value for any skill in the index. Manual install instructions, update/uninstall commands, and the full skill index are in [skills/README.md](skills/README.md). Skill content is MIT-licensed and makes no network requests of its own.

Agent-specific ready commands (the form used by [ANG Skills](https://angskills.com/k/mockmate-vsv2014) and other directories) and the integrity-verified discovery index are generated from the canonical `SKILL.md` sources:

```bash
npx skills add https://github.com/vsv2014/MockMate --skill mockmate-design-rehearsal -a claude-code
npx skills add https://github.com/vsv2014/MockMate --skill mockmate-design-rehearsal -a codex
npx skills add https://github.com/vsv2014/MockMate --skill mockmate-design-rehearsal -a cursor
```

- [Publisher registry manifest](skills/registry.json) — exact ready commands for all nine skills and supported agents.
- [Agent Skills Discovery index source](public/.well-known/agent-skills/index.json) — a draft v0.2.0 index with SHA-256 digests (`npm run skills:discovery` regenerates the index, archives, and registry). After deployment it is served at `https://mock-mate-theta-nine.vercel.app/.well-known/agent-skills/index.json`.

## Privacy and responsible use

Use authorized capture and comply with meeting and assessment rules. The local recorder keeps media on this device, separate from transcript/session data, and has no media-upload path. App-managed media, manifests, and retention preferences are encrypted at rest with per-account keys wrapped by OS secure storage. New recordings persist only the local user's assertion, not verified participant-consent proof. New captures offer 7-, 30- (default), and 90-day retention or keep-until-deleted; migrated legacy recordings remain protected until explicitly adopted. Account deletion removes the account's app-managed media and wrapped key, but does not remove external MP4 exports or OS backups. Server-side, deletion also removes the account's growth and referral ledger rows; only financial ledger kinds (revenue, commission, refund, credit purchases, subscriptions) are retained pseudonymised until the owner publishes a retention policy. Hosted practice content carries **no automatic expiry** yet, so export and deletion are the controls available today. MockMate does not send a recording notification to participants or the meeting service; app, platform, and OS indicators may differ. Tell everyone and obtain their agreement before recording; the app cannot verify participant consent. AI and transcription requests can still transmit selected inputs to configured providers. Never assume that recording or assistance is permitted. See [recording scope and release gates](docs/LOCAL_SESSION_RECORDING.md), [security](SECURITY.md) and [architecture](docs/ARCHITECTURE.md).

## Run from source

Use Node.js **24.x**. Install the desktop and backend dependencies from their lockfiles.

```bash
git clone https://github.com/vsv2014/MockMate.git
cd MockMate
npm ci
npm --prefix backend ci
npm run electron:dev
```

The workspace can boot without AI keys. Configure your provider in Settings or use `.env.example` as the template for an untracked development `.env` file — see [AI keys: where they go](#ai-keys-where-they-go). [Developer setup and checks](ONBOARDING.md)

## Documentation

- Start with the branded [documentation site](public/docs/index.html) — install, AI keys, Solo and Live guides, Skills, security, troubleshooting, and FAQ.
- Learn where the code lives and how requests, storage, and IPC fit together. [Architecture](docs/ARCHITECTURE.md)
- Check the pending work and native release gates. [Roadmap](docs/ROADMAP.md) · [Release checklist](docs/RELEASE_CHECKLIST.md)
- Find testing, deployment, operations, and historical records. [Documentation index](docs/README.md) · [Documentation cleanup & publishing guide](docs/DOCUMENTATION.md) · [Changelog](CHANGELOG.md)

## License

The public core in this repository is MIT-licensed; see [LICENSE](LICENSE). Third-party dependencies retain their own terms. Commercial skill materials are not included here and are distributed separately; see the [public-core/commercial boundary](docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md).
