<p align="center">
  <img src="../public/icon.svg" alt="MockMate" width="72" height="72">
</p>

# MockMate documentation

**Published installer and source:** see the [generated release facts](DISTRIBUTION_REGISTRY.md) and [download page](https://mock-mate-theta-nine.vercel.app/download.html). Native test candidates do not change published availability. Read [release information](RELEASE.md) and [validation status](evidence/VALIDATION_STATUS.md) before making availability or readiness claims. Dated reviews preserve original status and do not supersede current guides.

## Documentation site

The curated, branded documentation site is generated from [`guide/`](guide/) into [`public/docs/`](../public/docs/index.html) (served at `/docs/index.html`):

- [Get MockMate](guide/getting-started.md) · [AI keys & models](guide/ai-keys.md) · [Your first Interview Kit](guide/first-interview-kit.md)
- [Solo practice](guide/solo-practice.md) · [Live companion](guide/live-companion.md) · [Resume Studio & Jobs](guide/resume-studio-and-jobs.md) · [Documents & connected sources](guide/connected-sources.md)
- [Agent Skills](guide/agent-skills.md) · [Mobile companion](guide/mobile-app.md) · [Security & privacy](guide/security-and-privacy.md) · [Troubleshooting](guide/troubleshooting.md) · [FAQ](guide/faq.md) · [For developers](guide/developers.md)

Regenerate after editing a guide: `npm run docs:build`. How the cleanup is organized, and where new docs belong: [Documentation cleanup & publishing guide](DOCUMENTATION.md).

## Start here

| What you need | Where to look |
|---|---|
| Install or explore the app | [Project README](../README.md) |
| Set up a development checkout | [Developer onboarding](../ONBOARDING.md) · [Agent workflow](../AGENTS.md) |
| Find the code that owns a behavior | [Architecture and code ownership](ARCHITECTURE.md) |
| Decide what to work on next | [Roadmap](ROADMAP.md) · [Unreleased changes](../CHANGELOG.md) |
| Check what shipped or passed verification | [Changelog](../CHANGELOG.md) · [Validation status](evidence/VALIDATION_STATUS.md) · [GitHub releases](https://github.com/vsv2014/MockMate/releases) |

## Current guides

| Area | Documents |
|---|---|
| Release and packaging | [Release process and channels](RELEASE.md) · [Release checklist](RELEASE_CHECKLIST.md) · [Signing setup](../SIGNING.md) |
| Live device and recovery acceptance | [60-minute acceptance](LIVE_60_MIN_ACCEPTANCE.md) · [Interruption scenarios](INTERRUPTION_MATRIX.md) · [Screen-share verification](STEALTH_BROWSER_MATRIX.md) · [Dry-run evidence template](evidence/LIVE_DRY_RUN_TEMPLATE.md) |
| Deployment and security | [Hosted backend](DEPLOY_BACKEND.md) · [Secret rotation](SECRET_ROTATION.md) · [Security policy](../SECURITY.md) · Account export, deletion coverage and storage mapping: [audit §U](audits/MOCKMATE_ENGINEERING_AUDIT_2027-01-02.md) · [validation evidence](evidence/VALIDATION_STATUS.md) |
| Licensing, provenance, and public boundary | [Public core/commercial boundary](PUBLIC_CORE_COMMERCIAL_BOUNDARY.md) · [Dependency provenance](DEPENDENCY_PROVENANCE.md) · [MIT license](../LICENSE) |
| Local session recording | Source-only, Windows-first; not in the published v1.7.0 installer. No cloud upload; app-managed media/manifests are encrypted at rest with per-scope OS-wrapped keys. New recordings persist a local-user assertion, not participant-consent proof; legacy retention requires explicit adoption. [Current scope and privacy boundary](LOCAL_SESSION_RECORDING.md) · [Phased recording roadmap](RECORDING_ROADMAP.md) |
| Diagnostics and evaluation | [Diagnostics and log export](DIAGNOSTICS.md) · [Session metrics](SESSION_METRICS.md) · [Evaluation protocol](EVALS.md) · [Harness](../evals/README.md) · [Models](../evals/models/README.md) · [Voice](../evals/voice/README.md) · [Promptfoo](../evals/promptfoo/README.md) · [Rubric](../evals/rubric.md) |
| Desktop UI and data | [Readable UI](READABLE_DESKTOP_UI.md) · [SQLite storage](DESKTOP_SQLITE_PILOT.md) |
| Connectors and professional evidence | [Native account connection and sync](TRACK_B_CONNECTED_ACCOUNTS_OAUTH.md) · [ARCH design and acceptance](PROFESSIONAL_MODEL.md) |
| Structured design rehearsal | [Implementation ownership](ARCHITECTURE.md#structured-design-rehearsal-source-only-after-december-3-preview) · [Merged PR #185](https://github.com/vsv2014/MockMate/pull/185) · [Pending acceptance](ROADMAP.md) |
| Agent Skills and distribution | [Skill index and install](../skills/README.md) · [Ecosystem plan and compatibility matrix](SKILLS_ECOSYSTEM.md) · [Distribution registry](DISTRIBUTION_REGISTRY.md) |
| Internal business archive | [Business & marketing archive](internal/BUSINESS_MARKETING_ARCHIVE.md) — marketing, fundraising, and commercial material preserved in one internal document; not published on the docs site |
| Mobile | [Private-beta setup and device gates](MOBILE_BETA.md) |
| Media and automation | [PR template](../.github/PULL_REQUEST_TEMPLATE.md) |

## Proposals and research

- The hosted session-sync proposal starts with the [session contract](SESSION_CONTRACT_v1.md). Check the architecture and SQLite guide for the implemented local storage path.
- The [connector adapter spike](../spikes/composio-compat/README.md) documents the offline adapter experiment. Native connectors have their own guide above.

## Historical records

Superseded dated reviews and audits, old release notes (v1.5.2\u2013v1.6.12), execution snapshots, and one-off migration records were removed from the working tree in the documentation cleanup; they remain recoverable from git history at the pre-cleanup commit. What remains is the current release and validation record:

- [v1.7.0 release notes](RELEASE_NOTES_v1.7.0.md) (published preview) \u00b7 [v1.7.1 test release](TEST_RELEASE_v1.7.1.md) \u00b7 [Validation status](evidence/VALIDATION_STATUS.md) \u00b7 [Changelog](../CHANGELOG.md)

## Keep this index current

Update the owning guide when behavior or setup changes. User-facing guides belong in [`guide/`](guide/) and are published at [`public/docs/`](../public/docs/index.html) via `npm run docs:build` — see [DOCUMENTATION.md](DOCUMENTATION.md). Keep [`public/product-release.json`](../public/product-release.json) synchronized with the website, dashboard and README; run `node scripts/verify-public-release.mjs` before review. Distinguish published, source-only, private beta and proposed features. Do not rewrite dated test results. Put open work in the roadmap and test results in exact-revision evidence. Preserve release paths consumed by workflows or existing links. Keep raw interviews, credentials, screenshots, and customer data out of the repository.
