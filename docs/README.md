<p align="center">
  <img src="../public/icon.svg" alt="MockMate" width="72" height="72">
</p>

# MockMate documentation

**Published installer:** v1.7.0 unsigned Windows preview (December 3, 2026). **Source:** v1.7.1 and newer merged work — including source-only features not in that installer. Read [release information](RELEASE.md) and [validation status](evidence/VALIDATION_STATUS.md) before making availability or readiness claims. Dated reviews preserve original status and do not supersede current guides.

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
| Deployment and security | [Hosted backend](DEPLOY_BACKEND.md) · [Secret rotation](SECRET_ROTATION.md) · [Security policy](../SECURITY.md) |
| Licensing, provenance, and public boundary | [Public core/commercial boundary](PUBLIC_CORE_COMMERCIAL_BOUNDARY.md) · [Dependency provenance](DEPENDENCY_PROVENANCE.md) · [MIT license](../LICENSE) |
| Local session recording | Source-only, Windows-first; not in the published v1.7.0 installer. No cloud upload; app-managed media/manifests are encrypted at rest with per-scope OS-wrapped keys. New recordings persist a local-user assertion, not participant-consent proof; legacy retention requires explicit adoption. [Current scope and privacy boundary](LOCAL_SESSION_RECORDING.md) · [Phased recording roadmap](RECORDING_ROADMAP.md) |
| Diagnostics and evaluation | [Diagnostics and log export](DIAGNOSTICS.md) · [Session metrics](SESSION_METRICS.md) · [Evaluation protocol](EVALS.md) · [Harness](../evals/README.md) · [Models](../evals/models/README.md) · [Voice](../evals/voice/README.md) · [Promptfoo](../evals/promptfoo/README.md) · [Rubric](../evals/rubric.md) |
| Desktop UI and data | [Readable UI](READABLE_DESKTOP_UI.md) · [SQLite storage](DESKTOP_SQLITE_PILOT.md) |
| Connectors and professional evidence | [Native account connection and sync](TRACK_B_CONNECTED_ACCOUNTS_OAUTH.md) · [ARCH design and acceptance](PROFESSIONAL_MODEL.md) |
| Structured design rehearsal | [Implementation ownership](ARCHITECTURE.md#structured-design-rehearsal-source-only-after-december-3-preview) · [Merged PR #185](https://github.com/vsv2014/MockMate/pull/185) · [Pending acceptance](ROADMAP.md) |
| Agent Skills and distribution | [Skill index and install](../skills/README.md) · [Ecosystem plan and compatibility matrix](SKILLS_ECOSYSTEM.md) · [Distribution registry](DISTRIBUTION_REGISTRY.md) · [Execution progress](PROGRESS.md) |
| Commercial, growth and fundraising | [Pricing hypotheses](COMMERCIAL_PRICING.md) · [Analytics baseline](ANALYTICS_BASELINE.md) · [GTM and pipeline](GTM_PIPELINE.md) · [Competitive evidence](COMPETITIVE_BENCHMARK.md) · [Legal/security checklist](LEGAL_SECURITY_CHECKLIST.md) · [YC and investor drafts](fundraising/YC_APPLICATION_DRAFT.md) |
| Mobile | [Private-beta setup and device gates](MOBILE_BETA.md) |
| Media and automation | [Marketing assets](../marketing/README.md) · [Agent runner](ECC_AGENT_RUNNER.md) · [PR template](../.github/PULL_REQUEST_TEMPLATE.md) |

## Proposals and research

- [Research adoption and reliability baseline](RESEARCH_RELIABILITY_2026-12-02.md) records the current experiments, decisions, and reproducible fixtures. The roadmap owns their delivery priority.
- The hosted session-sync proposal starts with the [session contract](SESSION_CONTRACT_v1.md). Its supporting drafts cover [desktop migration](DESKTOP_MIGRATION_v1.md), [API gaps](SESSION_API_GAP_AUDIT_v1.md), [observability](SESSION_OBSERVABILITY_v1.md), and [operations](SESSION_OPERATIONS_v1.md). Check the architecture and SQLite guide for the implemented local storage path.
- The [connector adapter spike](../spikes/composio-compat/README.md) and its [implementation evidence](spikes/COMPOSIO_COMPAT_IMPLEMENTATION.md) document the offline adapter experiment. Native connectors have their own guide above.

## Historical records

The documents below preserve release notes, assumptions, and implementation evidence from their stated revisions. Use the current guides for setup and release decisions. The full categorized inventory of every Markdown file in the repository is in [DOCUMENTATION.md](DOCUMENTATION.md#appendix--inventory-of-every-markdown-file).

<details>
<summary>Historical release notes and validation</summary>

- Source and preview notes for [v1.5.2](RELEASE_NOTES_v1.5.2.md), [v1.5.5](RELEASE_NOTES_v1.5.5.md), [v1.6.0](RELEASE_NOTES_v1.6.0.md), [v1.6.2](RELEASE_NOTES_v1.6.2.md), [v1.6.4](RELEASE_NOTES_v1.6.4.md), [v1.6.5](RELEASE_NOTES_v1.6.5.md), [v1.6.6](RELEASE_NOTES_v1.6.6.md), [v1.6.11](RELEASE_NOTES_v1.6.11.md), and [v1.6.12](RELEASE_NOTES_v1.6.12.md).
- [v1.4.4 dry run](evidence/v1.4.4.md), [Live bug audit evidence](evidence/LIVE_BUG_AUDIT.md), and [integrated PR snapshot instructions](LOCAL_ALL_PRS_TESTING.md).

</details>

<details>
<summary>Engineering reviews and migration records</summary>

- Dated [December 5 architecture/remediation record](ARCHITECTURE_DECISION_REMEDIATION_2026-12-05.md), [December 2 PR review sequence](PR_REVIEW_SEQUENCE_2026-12-02.md), [December 3 journey audit](JOURNEY_ARCH_MODEL_AUDIT_2026-12-03.md), and [December 3 conceptual comparison](ARTEMIS_ARCH_COMPARISON_2026-12-03.md). These are historical/research records, not the current release checklist.
- December 2 [desktop overlay review](DESKTOP_OVERLAY_REVIEW_2026-12-02.md) and [lifecycle bug hunt](LIFECYCLE_BUG_HUNT_2026-12-02.md).
- [Model and audio review](MODEL_AND_AUDIO_REVIEW.md), [answer pipeline review](ANSWER_PIPELINE_REVIEW.md), [ARCH quality pass](ARCH_INTERVIEW_QUALITY.md), and [diagram language review](DIAGRAM_LANGUAGE_UX.md).
- [v1.5.2 blast radius](BLAST_RADIUS_REVIEW.md), [historical debris audit](../DEBRIS_AUDIT.md), [v1.6.6 cleanup](CLEANUP_EXECUTION_v1.6.6.md), [October dependency audit](DEPENDENCY_AUDIT_2026-10.md), [modernization reviews](MODERNIZATION_REVIEWS.md), and [Vitest 5 migration](VITEST5_MIGRATION.md).
- [Live preservation milestone](LIVE_PRESERVATION_P0.md) and [SQLite default and overlay restore milestone](SQLITE_DEFAULT_AND_OVERLAY_RESTORE.md).

</details>

<details>
<summary>Earlier product and design plans</summary>

- [Early workspace UI proposal](MM_PROMPT.md), [manual Sources & ARCH milestone](TRACK_B_SOURCES_ARCH_V1.md), and [original mobile plan](MOBILE_APP_PLAN.md).
- [Media production plan](MEDIA_PRODUCTION_PLAN.md) and [marketing brief](MARKETING_CONTENT_PROMPT.md).

</details>

## Keep this index current

Update the owning guide when behavior or setup changes. User-facing guides belong in [`guide/`](guide/) and are published at [`public/docs/`](../public/docs/index.html) via `npm run docs:build` — see [DOCUMENTATION.md](DOCUMENTATION.md). Keep [`public/product-release.json`](../public/product-release.json) synchronized with the website, dashboard and README; run `node scripts/verify-public-release.mjs` before review. Distinguish published, source-only, private beta and proposed features. Do not rewrite dated test results. Put open work in the roadmap and test results in exact-revision evidence. Preserve release paths consumed by workflows or existing links. Keep raw interviews, credentials, screenshots, and customer data out of the repository.
