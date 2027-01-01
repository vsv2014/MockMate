<p align="center">
  <img src="../public/icon.svg" alt="MockMate" width="72" height="72">
</p>

# Documentation cleanup & publishing guide

This file is the record of the documentation cleanup: what exists, what is published on the [documentation site](../public/docs/index.html), what stays in the repository as engineering record, and the rules for adding new docs. Start with [`docs/README.md`](README.md) for the index; start with the site for user guides.

## The problem this solves

Before this cleanup the repository had grown to **182 Markdown files** (197 including the new guide sources and this file) with no visual identity and no publishing boundary: user guides, engineering decisions, dated audits, release notes, fundraising drafts, and skill references all sat side by side as plain `.md`. Readers on GitHub saw raw text; there was no branded, searchable site.

## The model now

| Layer | Lives at | Audience | Published how |
| --- | --- | --- | --- |
| **Documentation site** | `docs/guide/*.md` → `public/docs/*.html` | Users, evaluators, press | Branded site at `/docs/index.html`; regenerate with `npm run docs:build` |
| **Current guides** | `docs/*.md`, root `README.md`, `ONBOARDING.md`, `SECURITY.md`, `SIGNING.md` | Developers, contributors, agents | Read on GitHub; linked from the site's Developers page |
| **Engineering record** | Dated reviews, audits, evidence, release notes under `docs/` | Maintainers, auditors | Retained in place; indexed, never rewritten |
| **Product references** | `skills/`, `evals/`, `tools/`, `spikes/`, `integrations/` | Skill/evaltool users | Read on GitHub; summarized from the site |

### Brand

The site (`public/docs/assets/docs.css`) reuses MockMate's existing identity — no new palette:

- Logo: `public/icon.svg` / `public/icon.png` in the top bar, hero, and footer.
- Colour: the logo's teal ramp — deep teal-black `#050d12`/`#0a1a20`, accents `#14b8a6 → #0d9488`, glow `#2be0d0`.
- Type: self-hosted Kanit headings (`public/fonts/`) + system sans body, matching `landing.html` and the app.
- Theme: the shared `mm-theme` local-storage key, so the docs toggle and the landing toggle agree.

## Cleanup decisions (and why nothing was deleted)

**No documentation files were deleted or moved.** That is deliberate, not unfinished tidiness:

- Repository rule (`docs/README.md`): *“Preserve release paths consumed by workflows or existing links. Do not rewrite dated test results.”*
- Scripts consume paths directly — e.g. `scripts/verify-execution-ledger.mjs` reads the root `EXECUTION_CHECKLIST.md`, and dry-run tooling expects `docs/evidence/v{version}.md`.
- Public pages (`public/*.html`), the README, and the skills install flow link to dozens of `docs/*.md` paths.
- Dated reviews are evidence. Rewriting or renaming them would falsify the record.

Cleanup instead means: **one curated public site, one index (`docs/README.md`), one inventory (below), and explicit categories** so nothing needs to be guessed.

Known duplicates are flagged, not silently merged:

| Path | Status |
| --- | --- |
| `EXECUTION_CHECKLIST.md` (root) | Persistent ledger consumed by `scripts/verify-execution-ledger.mjs`. Keep at root. `docs/EXECUTION_CHECKLIST.md` is a separate, longer checklist document. |
| `PULL_REQUEST_TEMPLATE.md` (root) vs `.github/PULL_REQUEST_TEMPLATE.md` | Differ. Root copy is referenced by `AGENTS.md`; `.github/` copy is what GitHub renders. Maintainers should reconcile wording intentionally — do not delete either blindly. |
| `DEBRIS_AUDIT.md` (root) | Historical audit, already marked superseded (see `docs/CLEANUP_EXECUTION_v1.6.6.md`). Retained as record. |

## Publishing rules for new docs

1. **User-facing?** Write it in `docs/guide/<slug>.md`, add a manifest entry in `scripts/build-docs.mjs` (slug, group, title, icon, one-line description), run `npm run docs:build`, and commit source + generated HTML together.
2. **Engineering guide?** Add/update the owning file in `docs/`, and link it from `docs/README.md`. Link it from the site's [For developers](../public/docs/developers.html) page if users need it.
3. **Dated review or evidence?** Name it with its date/version, put results in `docs/evidence/` where applicable, and never edit it afterwards to change history.
4. **Rules of the site:** guide sources use only the Markdown subset the generator supports (headings, paragraphs, flat/nested lists, tables, fenced code, `> [!NOTE|TIP|WARNING|IMPORTANT]` callouts, links). No raw HTML, so pages stay consistent when regenerated.
5. **Brand:** don't invent colours inline. If the site needs a new shade, change the variables at the top of `public/docs/assets/docs.css`.

## Regenerating the inventory

The appendix below is generated from the working tree. Regenerate it with:

Re-walk the tree for `*.md`, classify by the category rules above (site source → `docs/guide/`; current guide → linked from `docs/README.md`; reference → `skills|evals|tools|spikes|integrations`; evidence → `docs/evidence/` or release notes; internal → `docs/fundraising/`, `marketing/`, prompts, ledgers; everything else dated/historical), and replace the appendix.


## Appendix — inventory of every Markdown file

Total: **197 files**. Categories: **A** docs-site source (published), **B** current guides (maintained, linked from `docs/README.md`), **C** product/eval references (`skills/`, `evals/`, `tools/`, `spikes/`), **D** evidence & release record (never rewritten), **E** historical/dated record (retained, read for context), **F** internal planning (fundraising/marketing). Paths are preserved — see “Cleanup decisions” above.

### A · Docs-site source (13)

| File | Lines | First heading |
| --- | ---: | --- |
| [docs/guide/agent-skills.md](guide/agent-skills.md) | 39 | Agent Skills |
| [docs/guide/ai-keys.md](guide/ai-keys.md) | 64 | AI keys & models |
| [docs/guide/connected-sources.md](guide/connected-sources.md) | 26 | Documents & connected sources |
| [docs/guide/developers.md](guide/developers.md) | 48 | For developers |
| [docs/guide/faq.md](guide/faq.md) | 37 | Frequently asked questions |
| [docs/guide/first-interview-kit.md](guide/first-interview-kit.md) | 42 | Your first Interview Kit |
| [docs/guide/getting-started.md](guide/getting-started.md) | 65 | Get MockMate |
| [docs/guide/live-companion.md](guide/live-companion.md) | 36 | Live companion |
| [docs/guide/mobile-app.md](guide/mobile-app.md) | 30 | Mobile companion |
| [docs/guide/resume-studio-and-jobs.md](guide/resume-studio-and-jobs.md) | 32 | Resume Studio & Jobs |
| [docs/guide/security-and-privacy.md](guide/security-and-privacy.md) | 35 | Security & privacy |
| [docs/guide/solo-practice.md](guide/solo-practice.md) | 31 | Solo practice |
| [docs/guide/troubleshooting.md](guide/troubleshooting.md) | 31 | Troubleshooting & diagnostics |

### B · Current guide (52)

| File | Lines | First heading |
| --- | ---: | --- |
| [AGENTS.md](../AGENTS.md) | 196 | MockMate agent workflow |
| [CHANGELOG.md](../CHANGELOG.md) | 325 | Changelog |
| [ONBOARDING.md](../ONBOARDING.md) | 53 | MockMate developer onboarding |
| [README.md](../README.md) | 114 | MockMate |
| [SECURITY.md](../SECURITY.md) | 29 | Security policy |
| [SIGNING.md](../SIGNING.md) | 119 | Code Signing (Windows + macOS) |
| [docs/ANALYTICS_BASELINE.md](ANALYTICS_BASELINE.md) | 74 | Product analytics baseline & metric definitions |
| [docs/ARCHITECTURE.md](ARCHITECTURE.md) | 224 | MockMate architecture |
| [docs/ASSET_PROVENANCE.md](ASSET_PROVENANCE.md) | 32 | Public asset provenance and redistribution review |
| [docs/CAPABILITY_INVENTORY.md](CAPABILITY_INVENTORY.md) | 60 | Capability inventory (2026-12-18) |
| [docs/COMMERCIAL_PRICING.md](COMMERCIAL_PRICING.md) | 59 | Commercial offer & pricing hypotheses |
| [docs/COMPETITIVE_BENCHMARK.md](COMPETITIVE_BENCHMARK.md) | 58 | Competitive benchmark evidence |
| [docs/COMPLETION_MATRIX.md](COMPLETION_MATRIX.md) | 48 | Phase Zero — Evidence-based completion matrix (2026-12-18) |
| [docs/COMPOSIO_SETUP.md](COMPOSIO_SETUP.md) | 104 | Composio Google Drive connector — setup |
| [docs/DEPENDENCY_PROVENANCE.md](DEPENDENCY_PROVENANCE.md) | 39 | Dependency provenance and license review |
| [docs/DEPLOY_BACKEND.md](DEPLOY_BACKEND.md) | 215 | Deploying MockMate's hosted backend |
| [docs/DESKTOP_MIGRATION_v1.md](DESKTOP_MIGRATION_v1.md) | 53 | Desktop migration v1 |
| [docs/DESKTOP_SQLITE_PILOT.md](DESKTOP_SQLITE_PILOT.md) | 43 | Desktop SQLite pilot |
| [docs/DIAGNOSTICS.md](DIAGNOSTICS.md) | 96 | Production diagnostics |
| [docs/DISTRIBUTION_REGISTRY.md](DISTRIBUTION_REGISTRY.md) | 68 | Distribution registry — Agent Skills channels |
| [docs/EVALS.md](EVALS.md) | 74 | Offline evals / CI gate |
| [docs/GTM_PIPELINE.md](GTM_PIPELINE.md) | 87 | Global customer acquisition, discovery & sales pipeline |
| [docs/LEGAL_SECURITY_CHECKLIST.md](LEGAL_SECURITY_CHECKLIST.md) | 82 | Legal & security readiness checklist |
| [docs/LOCAL_SESSION_RECORDING.md](LOCAL_SESSION_RECORDING.md) | 43 | Local session recording (P0) |
| [docs/MANAGED_VS_BYOK.md](MANAGED_VS_BYOK.md) | 114 | Managed SaaS vs BYOK — research note and decision |
| [docs/MOBILE_BETA.md](MOBILE_BETA.md) | 66 | MockMate mobile beta runbook |
| [docs/PROFESSIONAL_MODEL.md](PROFESSIONAL_MODEL.md) | 222 | ARCH professional model (Professional State Graph) |
| [docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md](PUBLIC_CORE_COMMERCIAL_BOUNDARY.md) | 33 | Public core and commercial-skill boundary |
| [docs/READABLE_DESKTOP_UI.md](READABLE_DESKTOP_UI.md) | 58 | Readable desktop UI and window access |
| [docs/README.md](README.md) | 72 | MockMate documentation |
| [docs/RECORDING_ROADMAP.md](RECORDING_ROADMAP.md) | 107 | MockMate recording roadmap |
| [docs/RELEASE.md](RELEASE.md) | 55 | MockMate desktop release guide |
| [docs/RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) | 195 | MockMate release checklist |
| [docs/ROADMAP.md](ROADMAP.md) | 59 | MockMate roadmap |
| [docs/SECRET_ROTATION.md](SECRET_ROTATION.md) | 51 | Secret rotation |
| [docs/SESSION_API_GAP_AUDIT_v1.md](SESSION_API_GAP_AUDIT_v1.md) | 30 | Session API gap audit v1 |
| [docs/SESSION_CONTRACT_v1.md](SESSION_CONTRACT_v1.md) | 109 | Session contract v1 |
| [docs/SESSION_METRICS.md](SESSION_METRICS.md) | 35 | Session metrics (Phase 6) |
| [docs/SESSION_OBSERVABILITY_v1.md](SESSION_OBSERVABILITY_v1.md) | 15 | Session observability v1 |
| [docs/SESSION_OPERATIONS_v1.md](SESSION_OPERATIONS_v1.md) | 32 | Session operations and rollout v1 |
| [docs/SKILLS_ECOSYSTEM.md](SKILLS_ECOSYSTEM.md) | 342 | Agent Skills ecosystem |
| [docs/STT_STREAMS.md](STT_STREAMS.md) | 59 | Durable STT stream slots |
| [docs/TRACK_B_CONNECTED_ACCOUNTS_OAUTH.md](TRACK_B_CONNECTED_ACCOUNTS_OAUTH.md) | 163 | Track B — Connected account OAuth, selected-source synchronization and |
| [docs/USAGE_LEASES.md](USAGE_LEASES.md) | 56 | Durable usage leases |
| [docs/architecture/CONTINUATION.md](architecture/CONTINUATION.md) | 29 | Architecture continuation — 2026-12-18 |
| [docs/architecture/DUPLICATION_LEDGER.md](architecture/DUPLICATION_LEDGER.md) | 38 | Duplication budget and ledger |
| [docs/architecture/FEATURE_MATRIX.md](architecture/FEATURE_MATRIX.md) | 23 | Cross-platform feature matrix |
| [docs/architecture/OWNERSHIP_MAP.md](architecture/OWNERSHIP_MAP.md) | 33 | Cross-runtime ownership map |
| [docs/architecture/PLATFORM_CENTRALIZATION.md](architecture/PLATFORM_CENTRALIZATION.md) | 41 | Platform centralization procedure |
| [docs/architecture/SINGLE_PRODUCT_CORE.md](architecture/SINGLE_PRODUCT_CORE.md) | 26 | Single product core |
| [docs/evidence/LIVE_DRY_RUN_TEMPLATE.md](evidence/LIVE_DRY_RUN_TEMPLATE.md) | 43 | Live dry-run evidence — vX.Y.Z |
| [docs/evidence/VALIDATION_STATUS.md](evidence/VALIDATION_STATUS.md) | 241 | Validation status |

### C · Product/eval reference (66)

| File | Lines | First heading |
| --- | ---: | --- |
| [.agents/skills/mockmate-gstack/SKILL.md](../.agents/skills/mockmate-gstack/SKILL.md) | 52 | MockMate gstack (portable, opt-in) |
| [evals/README.md](../evals/README.md) | 52 | MockMate model evals |
| [evals/models/README.md](../evals/models/README.md) | 103 | Provider comparison baseline |
| [evals/promptfoo/README.md](../evals/promptfoo/README.md) | 15 | Promptfoo evaluation spike |
| [evals/rubric.md](../evals/rubric.md) | 10 | — |
| [evals/voice/README.md](../evals/voice/README.md) | 14 | Voice turn-detection scoring contract |
| [integrations/apify-role-rehearsal/README.md](../integrations/apify-role-rehearsal/README.md) | 15 | Role rehearsal starter (unpublished Actor candidate) |
| [skills/README.md](../skills/README.md) | 165 | MockMate Agent Skills |
| [skills/mockmate-arch-critique/README.md](../skills/mockmate-arch-critique/README.md) | 55 | mockmate-arch-critique |
| [skills/mockmate-arch-critique/SKILL.md](../skills/mockmate-arch-critique/SKILL.md) | 143 | MockMate Architecture Critique |
| [skills/mockmate-arch-critique/assets/critique-template.md](../skills/mockmate-arch-critique/assets/critique-template.md) | 50 | Architecture critique — <design title> |
| [skills/mockmate-arch-critique/references/failure-mode-checklist.md](../skills/mockmate-arch-critique/references/failure-mode-checklist.md) | 57 | Failure-mode sweep checklist & severity guide (contract v1.0.0) |
| [skills/mockmate-arch-critique/references/privacy-and-use.md](../skills/mockmate-arch-critique/references/privacy-and-use.md) | 28 | Privacy and responsible use |
| [skills/mockmate-behavioral-rehearsal/README.md](../skills/mockmate-behavioral-rehearsal/README.md) | 54 | mockmate-behavioral-rehearsal |
| [skills/mockmate-behavioral-rehearsal/SKILL.md](../skills/mockmate-behavioral-rehearsal/SKILL.md) | 124 | MockMate Behavioral Rehearsal |
| [skills/mockmate-behavioral-rehearsal/assets/scorecard-template.md](../skills/mockmate-behavioral-rehearsal/assets/scorecard-template.md) | 31 | Behavioral rehearsal scorecard |
| [skills/mockmate-behavioral-rehearsal/references/feedback-rubric.md](../skills/mockmate-behavioral-rehearsal/references/feedback-rubric.md) | 61 | Behavioral feedback rubric (v1.0.0) |
| [skills/mockmate-behavioral-rehearsal/references/privacy-and-use.md](../skills/mockmate-behavioral-rehearsal/references/privacy-and-use.md) | 31 | Privacy and responsible use |
| [skills/mockmate-behavioral-rehearsal/references/question-bank.md](../skills/mockmate-behavioral-rehearsal/references/question-bank.md) | 65 | Behavioral question bank (families + strong-answer anchors) |
| [skills/mockmate-coding-practice/README.md](../skills/mockmate-coding-practice/README.md) | 58 | mockmate-coding-practice |
| [skills/mockmate-coding-practice/SKILL.md](../skills/mockmate-coding-practice/SKILL.md) | 130 | MockMate Coding Practice |
| [skills/mockmate-coding-practice/assets/scorecard-template.md](../skills/mockmate-coding-practice/assets/scorecard-template.md) | 33 | Coding practice scorecard |
| [skills/mockmate-coding-practice/references/privacy-and-use.md](../skills/mockmate-coding-practice/references/privacy-and-use.md) | 34 | Privacy and responsible use |
| [skills/mockmate-coding-practice/references/problems.md](../skills/mockmate-coding-practice/references/problems.md) | 102 | Curated fallback problem bank |
| [skills/mockmate-coding-practice/references/review-rubric.md](../skills/mockmate-coding-practice/references/review-rubric.md) | 53 | Coding practice review rubric (v1.0.0) |
| [skills/mockmate-design-rehearsal/README.md](../skills/mockmate-design-rehearsal/README.md) | 71 | mockmate-design-rehearsal |
| [skills/mockmate-design-rehearsal/SKILL.md](../skills/mockmate-design-rehearsal/SKILL.md) | 161 | MockMate Design Rehearsal |
| [skills/mockmate-design-rehearsal/assets/scorecard-template.md](../skills/mockmate-design-rehearsal/assets/scorecard-template.md) | 34 | Design rehearsal scorecard |
| [skills/mockmate-design-rehearsal/references/examples.md](../skills/mockmate-design-rehearsal/references/examples.md) | 52 | Worked examples |
| [skills/mockmate-design-rehearsal/references/privacy-and-use.md](../skills/mockmate-design-rehearsal/references/privacy-and-use.md) | 32 | Privacy and responsible use |
| [skills/mockmate-design-rehearsal/references/rubric.md](../skills/mockmate-design-rehearsal/references/rubric.md) | 57 | Design rehearsal rubric (v1.1.0) |
| [skills/mockmate-design-rehearsal/references/scenarios.md](../skills/mockmate-design-rehearsal/references/scenarios.md) | 168 | Design rehearsal scenarios |
| [skills/mockmate-hld-rehearsal/README.md](../skills/mockmate-hld-rehearsal/README.md) | 51 | mockmate-hld-rehearsal |
| [skills/mockmate-hld-rehearsal/SKILL.md](../skills/mockmate-hld-rehearsal/SKILL.md) | 152 | MockMate HLD Rehearsal |
| [skills/mockmate-hld-rehearsal/assets/scorecard-template.md](../skills/mockmate-hld-rehearsal/assets/scorecard-template.md) | 34 | HLD rehearsal scorecard |
| [skills/mockmate-hld-rehearsal/references/examples.md](../skills/mockmate-hld-rehearsal/references/examples.md) | 53 | Worked examples (HLD) |
| [skills/mockmate-hld-rehearsal/references/privacy-and-use.md](../skills/mockmate-hld-rehearsal/references/privacy-and-use.md) | 29 | Privacy and responsible use |
| [skills/mockmate-hld-rehearsal/references/rubric.md](../skills/mockmate-hld-rehearsal/references/rubric.md) | 57 | HLD rehearsal rubric (v1.0.0) |
| [skills/mockmate-hld-rehearsal/references/scenarios.md](../skills/mockmate-hld-rehearsal/references/scenarios.md) | 135 | HLD rehearsal scenarios |
| [skills/mockmate-professional-readiness/README.md](../skills/mockmate-professional-readiness/README.md) | 56 | mockmate-professional-readiness |
| [skills/mockmate-professional-readiness/SKILL.md](../skills/mockmate-professional-readiness/SKILL.md) | 129 | MockMate Professional Readiness Assessment |
| [skills/mockmate-professional-readiness/assets/readiness-report-template.md](../skills/mockmate-professional-readiness/assets/readiness-report-template.md) | 34 | Readiness report — <role> · <loop format or "generic template (labelle |
| [skills/mockmate-professional-readiness/references/privacy-and-use.md](../skills/mockmate-professional-readiness/references/privacy-and-use.md) | 30 | Privacy and responsible use |
| [skills/mockmate-professional-readiness/references/readiness-rules.md](../skills/mockmate-professional-readiness/references/readiness-rules.md) | 76 | Readiness rules: dimensions, calibration, self-assessment (v1.0.0) |
| [skills/mockmate-resume-gap/README.md](../skills/mockmate-resume-gap/README.md) | 55 | mockmate-resume-gap |
| [skills/mockmate-resume-gap/SKILL.md](../skills/mockmate-resume-gap/SKILL.md) | 129 | MockMate Resume & Role Gap Analysis |
| [skills/mockmate-resume-gap/assets/gap-report-template.md](../skills/mockmate-resume-gap/assets/gap-report-template.md) | 37 | Resume ↔ role gap report — <target role> |
| [skills/mockmate-resume-gap/references/matching-rules.md](../skills/mockmate-resume-gap/references/matching-rules.md) | 55 | Matching rules & quality checklist (contract v1.0.0) |
| [skills/mockmate-resume-gap/references/privacy-and-use.md](../skills/mockmate-resume-gap/references/privacy-and-use.md) | 31 | Privacy and responsible use |
| [skills/mockmate-role-interview-kit/README.md](../skills/mockmate-role-interview-kit/README.md) | 54 | mockmate-role-interview-kit |
| [skills/mockmate-role-interview-kit/SKILL.md](../skills/mockmate-role-interview-kit/SKILL.md) | 142 | MockMate Role Interview Kit |
| [skills/mockmate-role-interview-kit/assets/kit-template.md](../skills/mockmate-role-interview-kit/assets/kit-template.md) | 46 | Interview Kit — <role> (<level>) |
| [skills/mockmate-role-interview-kit/references/kit-structure.md](../skills/mockmate-role-interview-kit/references/kit-structure.md) | 62 | Kit structure & quality checklist (contract v1.0.0) |
| [skills/mockmate-role-interview-kit/references/privacy-and-use.md](../skills/mockmate-role-interview-kit/references/privacy-and-use.md) | 30 | Privacy and responsible use |
| [skills/mockmate-role-interview-kit/references/question-patterns.md](../skills/mockmate-role-interview-kit/references/question-patterns.md) | 51 | Question patterns by theme (with anchors) |
| [skills/mockmate-tech-communication/README.md](../skills/mockmate-tech-communication/README.md) | 55 | mockmate-tech-communication |
| [skills/mockmate-tech-communication/SKILL.md](../skills/mockmate-tech-communication/SKILL.md) | 122 | MockMate Technical Communication Assessment |
| [skills/mockmate-tech-communication/assets/scorecard-template.md](../skills/mockmate-tech-communication/assets/scorecard-template.md) | 36 | Technical communication scorecard |
| [skills/mockmate-tech-communication/references/communication-rubric.md](../skills/mockmate-tech-communication/references/communication-rubric.md) | 62 | Communication assessment rubric (v1.0.0) |
| [skills/mockmate-tech-communication/references/privacy-and-use.md](../skills/mockmate-tech-communication/references/privacy-and-use.md) | 31 | Privacy and responsible use |
| [spikes/composio-compat/README.md](../spikes/composio-compat/README.md) | 27 | Composio compatibility spike — offline preview policy |
| [tools/gstack/README.md](../tools/gstack/README.md) | 47 | gstack portable development integration |
| [tools/gstack/vendor/agents-digest/gstack-AGENTS.md](../tools/gstack/vendor/agents-digest/gstack-AGENTS.md) | 36 | gstack digest v1.113.1.0 — regenerate/re-copy after upgrading gstack |
| [tools/gstack/vendor/review/checklist.md](../tools/gstack/vendor/review/checklist.md) | 268 | Pre-Landing Review Checklist |
| [tools/gstack/vendor/review/references/blocker-gate.md](../tools/gstack/vendor/review/references/blocker-gate.md) | 53 | Blocker Gate & Calibration Reference |
| [tools/intent-revision/README.md](../tools/intent-revision/README.md) | 62 | Intent revision replay lab |

### D · Evidence & release record (13)

| File | Lines | First heading |
| --- | ---: | --- |
| [docs/RELEASE_NOTES_v1.5.2.md](RELEASE_NOTES_v1.5.2.md) | 92 | MockMate v1.5.2 Release Notes |
| [docs/RELEASE_NOTES_v1.5.5.md](RELEASE_NOTES_v1.5.5.md) | 61 | MockMate v1.5.5 — Superseded Release Candidate Notes |
| [docs/RELEASE_NOTES_v1.6.0.md](RELEASE_NOTES_v1.6.0.md) | 44 | MockMate v1.6.0 — Source Release Notes |
| [docs/RELEASE_NOTES_v1.6.11.md](RELEASE_NOTES_v1.6.11.md) | 24 | MockMate Personal Preview v1.6.11 — Sources & ARCH (Track B v1 slice) |
| [docs/RELEASE_NOTES_v1.6.12.md](RELEASE_NOTES_v1.6.12.md) | 27 | MockMate Personal Preview v1.6.12 — OAuth and ARCH integration candida |
| [docs/RELEASE_NOTES_v1.6.2.md](RELEASE_NOTES_v1.6.2.md) | 13 | MockMate v1.6.2 |
| [docs/RELEASE_NOTES_v1.6.4.md](RELEASE_NOTES_v1.6.4.md) | 101 | MockMate v1.6.4 Release Notes |
| [docs/RELEASE_NOTES_v1.6.5.md](RELEASE_NOTES_v1.6.5.md) | 143 | MockMate v1.6.5 Release Notes |
| [docs/RELEASE_NOTES_v1.6.6.md](RELEASE_NOTES_v1.6.6.md) | 19 | MockMate v1.6.6 Release Notes |
| [docs/RELEASE_NOTES_v1.7.0.md](RELEASE_NOTES_v1.7.0.md) | 35 | MockMate 1.7.0 unsigned Windows preview |
| [docs/TEST_RELEASE_v1.7.1.md](TEST_RELEASE_v1.7.1.md) | 19 | MockMate 1.7.1 personal test candidate |
| [docs/evidence/LIVE_BUG_AUDIT.md](evidence/LIVE_BUG_AUDIT.md) | 62 | Live interview defects — prioritized release gate |
| [docs/evidence/v1.4.4.md](evidence/v1.4.4.md) | 48 | Live dry-run evidence — v1.4.4 |

### E · Historical / dated record (39)

| File | Lines | First heading |
| --- | ---: | --- |
| [.github/PULL_REQUEST_TEMPLATE.md](../.github/PULL_REQUEST_TEMPLATE.md) | 21 | — |
| [DEBRIS_AUDIT.md](../DEBRIS_AUDIT.md) | 804 | MockMate Debris Audit — v1.4.x → v1.6.4 |
| [EXECUTION_CHECKLIST.md](../EXECUTION_CHECKLIST.md) | 82 | MockMate Execution Checklist (persistent ledger) |
| [PULL_REQUEST_TEMPLATE.md](../PULL_REQUEST_TEMPLATE.md) | 40 | — |
| [docs/ANSWER_PIPELINE_REVIEW.md](ANSWER_PIPELINE_REVIEW.md) | 4255 | MockMate answer pipeline review — PR #95 |
| [docs/ARCHITECTURE_DECISION_REMEDIATION_2026-12-05.md](ARCHITECTURE_DECISION_REMEDIATION_2026-12-05.md) | 124 | Architecture decision and remediation record — 2026-12-05 |
| [docs/ARCH_INTERVIEW_QUALITY.md](ARCH_INTERVIEW_QUALITY.md) | 36 | ARCH interview quality: implemented scope |
| [docs/ARTEMIS_ARCH_COMPARISON_2026-12-03.md](ARTEMIS_ARCH_COMPARISON_2026-12-03.md) | 48 | Artemis and MockMate ARCH |
| [docs/BLAST_RADIUS_REVIEW.md](BLAST_RADIUS_REVIEW.md) | 94 | PR #45 / v1.5.2 Blast-Radius Review — Final State |
| [docs/CLEANUP_EXECUTION_v1.6.6.md](CLEANUP_EXECUTION_v1.6.6.md) | 183 | v1.6.6 debris cleanup execution |
| [docs/DEPENDENCY_AUDIT_2026-10.md](DEPENDENCY_AUDIT_2026-10.md) | 79 | Dependency audit — 2026-10 |
| [docs/DESKTOP_OVERLAY_REVIEW_2026-12-02.md](DESKTOP_OVERLAY_REVIEW_2026-12-02.md) | 31 | MockMate overlay and desktop review |
| [docs/DIAGRAM_LANGUAGE_UX.md](DIAGRAM_LANGUAGE_UX.md) | 23 | Diagram, language and readability correction |
| [docs/DOCUMENTATION.md](DOCUMENTATION.md) | 70 | Documentation cleanup & publishing guide |
| [docs/ECC_AGENT_RUNNER.md](ECC_AGENT_RUNNER.md) | 62 | ECC-style Codex agent runner |
| [docs/EXECUTION_CHECKLIST.md](EXECUTION_CHECKLIST.md) | 122 | MockMate execution checklist |
| [docs/INTERRUPTION_MATRIX.md](INTERRUPTION_MATRIX.md) | 67 | Real-session interruption / recovery matrix |
| [docs/JOURNEY_ARCH_MODEL_AUDIT_2026-12-03.md](JOURNEY_ARCH_MODEL_AUDIT_2026-12-03.md) | 45 | Signup, model lifecycle, and ARCH audit |
| [docs/LIFECYCLE_BUG_HUNT_2026-12-02.md](LIFECYCLE_BUG_HUNT_2026-12-02.md) | 57 | Desktop lifecycle bug hunt |
| [docs/LIVE_60_MIN_ACCEPTANCE.md](LIVE_60_MIN_ACCEPTANCE.md) | 96 | MockMate — supervised 60-minute Windows Live acceptance |
| [docs/LIVE_PRESERVATION_P0.md](LIVE_PRESERVATION_P0.md) | 21 | Live preservation P0 |
| [docs/LOCAL_ALL_PRS_TESTING.md](LOCAL_ALL_PRS_TESTING.md) | 67 | Test the November 9 integrated MockMate snapshot |
| [docs/LOCAL_RECORDING_ARCHITECTURE_DECISION_2026-12-17.md](LOCAL_RECORDING_ARCHITECTURE_DECISION_2026-12-17.md) | 104 | Local recording architecture decision — 2026-12-17 |
| [docs/MANAGED_E2E_VERIFICATION.md](MANAGED_E2E_VERIFICATION.md) | 105 | Managed (hosted, paid) AI — End-to-End Verification |
| [docs/MEDIA_PRODUCTION_PLAN.md](MEDIA_PRODUCTION_PLAN.md) | 95 | MockMate Media Production Plan |
| [docs/MOBILE_APP_PLAN.md](MOBILE_APP_PLAN.md) | 7 | Historical mobile product plan |
| [docs/MODEL_AND_AUDIO_REVIEW.md](MODEL_AND_AUDIO_REVIEW.md) | 132 | Model routing and Live audio review for v1.6.2–v1.6.3 |
| [docs/MODERNIZATION_REVIEWS.md](MODERNIZATION_REVIEWS.md) | 226 | Platform modernization review ledger |
| [docs/PARTNER_ACCEPTANCE.md](PARTNER_ACCEPTANCE.md) | 19 | Partner pilot acceptance — implementation handoff |
| [docs/PROGRESS.md](PROGRESS.md) | 122 | Execution progress — global distribution, commercialization & YC readi |
| [docs/PR_REVIEW_SEQUENCE_2026-12-02.md](PR_REVIEW_SEQUENCE_2026-12-02.md) | 61 | MockMate PR review sequence |
| [docs/RESEARCH_RELIABILITY_2026-12-02.md](RESEARCH_RELIABILITY_2026-12-02.md) | 161 | MockMate research and reliability engineering |
| [docs/SHARED_CONTRACT_HANDOFF_2026-12-18.md](SHARED_CONTRACT_HANDOFF_2026-12-18.md) | 60 | Shared runtime contract and transport handoff |
| [docs/SQLITE_DEFAULT_AND_OVERLAY_RESTORE.md](SQLITE_DEFAULT_AND_OVERLAY_RESTORE.md) | 7 | SQLite default and overlay restoration |
| [docs/STEALTH_BROWSER_MATRIX.md](STEALTH_BROWSER_MATRIX.md) | 55 | Stealth + overlay compatibility matrix |
| [docs/TRACK_B_SOURCES_ARCH_V1.md](TRACK_B_SOURCES_ARCH_V1.md) | 39 | Track B — Sources & ARCH v1 reviewed-import milestone |
| [docs/VITEST5_MIGRATION.md](VITEST5_MIGRATION.md) | 33 | Vitest 5 migration gate |
| [docs/engineering/gstack-pilot.md](engineering/gstack-pilot.md) | 82 | Optional gstack workflow pilot |
| [docs/spikes/COMPOSIO_COMPAT_IMPLEMENTATION.md](spikes/COMPOSIO_COMPAT_IMPLEMENTATION.md) | 30 | Connector compatibility spike — evidence ledger |

### F · Internal planning (14)

| File | Lines | First heading |
| --- | ---: | --- |
| [docs/EXECUTION_LEDGER_2026-12-22.md](EXECUTION_LEDGER_2026-12-22.md) | 42 | MockMate Execution Ledger — December 22, 2026 |
| [docs/MARKETING_CONTENT_PROMPT.md](MARKETING_CONTENT_PROMPT.md) | 86 | MockMate Promotional Content Research & Production Prompt |
| [docs/MM_PROMPT.md](MM_PROMPT.md) | 137 | MM Prompt — Early MockMate desktop design review |
| [docs/fundraising/DEMO_SCRIPT.md](fundraising/DEMO_SCRIPT.md) | 66 | Working product demo — script & verification |
| [docs/fundraising/DUE_DILIGENCE_CHECKLIST.md](fundraising/DUE_DILIGENCE_CHECKLIST.md) | 86 | Private due-diligence checklist (investor readiness) |
| [docs/fundraising/FOUNDER_QUESTIONNAIRE.md](fundraising/FOUNDER_QUESTIONNAIRE.md) | 105 | Founder questionnaire — single source for every fundraising [FILL] |
| [docs/fundraising/FOUNDER_VIDEO_OUTLINE.md](fundraising/FOUNDER_VIDEO_OUTLINE.md) | 46 | One-minute founder video — bullet outline |
| [docs/fundraising/FUNDING_TRACKER.md](fundraising/FUNDING_TRACKER.md) | 40 | Funding & accelerator opportunity tracker |
| [docs/fundraising/INVESTOR_DECK.md](fundraising/INVESTOR_DECK.md) | 44 | Investor pitch deck — outline (slide-by-slide) |
| [docs/fundraising/INVESTOR_DISCOVERY.md](fundraising/INVESTOR_DISCOVERY.md) | 91 | Investor & partner discovery (Phase 11) — researched 2026-12-18 |
| [docs/fundraising/YC_APPLICATION_DRAFT.md](fundraising/YC_APPLICATION_DRAFT.md) | 127 | YC application draft — Spring 2027 (X27) |
| [marketing/README.md](../marketing/README.md) | 28 | MockMate marketing |
| [marketing/agensi-submission.md](../marketing/agensi-submission.md) | 189 | Agensi submission copy — all 9 skills (free listings) |
| [marketing/discovery-log.md](../marketing/discovery-log.md) | 30 | Customer discovery log |
