# Legal & security readiness checklist

**This is an internal working checklist, not legal advice and not a
compliance claim.** Adding a document or disclaimer does not make MockMate
legally compliant. Every "draft" below must be reviewed by qualified counsel
before publication or reliance. No counsel has reviewed anything yet
(status 2026-12-18).

## A. Documents to draft → counsel review

| # | Document | Status | Notes |
|---|---|---|---|
| A1 | Terms of Service (consumer, India + global) | missing — draft needed | subscription terms, refund policy, BYOK vs managed responsibilities |
| A2 | Acceptable Use Policy | missing — draft needed | must prohibit assisting live assessments without organizer authorization; prohibit defeating assessment controls; no concealment assistance |
| A3 | Privacy Policy | partial (descriptions in SECURITY.md/landing/LOCAL_SESSION_RECORDING.md) | needs standalone legal-grade policy: what is collected (BYOK vs managed), retention, deletion, subprocessors |
| A4 | Data retention & deletion documentation | partial | recording retention 7/30/90/keep + account deletion behavior documented in-repo; extend to all data classes |
| A5 | Security overview (customer-facing) | partial (SECURITY.md is contributor-facing) | summarize auth, encryption, key handling without overclaiming |
| A6 | Commercial license terms (separate layer) | missing | for commercial skill packages — outside this repo |
| A7 | Marketplace-specific terms acceptance | per platform | Agensi/Apple/Google/MS each impose terms — record acceptance ownership |

## B. Jurisdiction checklist (counsel must assess each)

| Jurisdiction | Topics to assess | Product touchpoints |
|---|---|---|
| India | IT Act 2000 + amendments, DPDP Act 2023 rules (consent, breach, children's data), recording/consent norms (one-party vs all-party expectations), consumer protection (CPA 2019) for subscriptions | primary market; hosted backend; recording feature |
| United States | state recording laws (one-party vs two-party: CA, FL, IL, PA, WA…), state privacy laws (CCPA/CPRA, Colorado, Texas, Virginia…), FTC Act deception guidance (avoid undetectability claims), auto-renewal laws (CA ARL, NY) for subscriptions | Live + recording + subscriptions |
| EU | GDPR (lawful basis, DPIA, international transfers, data-subject rights), ePrivacy for capture, AI Act transparency obligations for relevant uses, consumer rights directive for digital content | any EU users; hosted processing |
| Other launch markets | local recording + privacy + consumer rules per country; export/sanctions screening | staged expansion — assess before entering |

## C. Recording & assistance rules (product behavior — already implemented, keep honest)

- [x] Explicit user-controlled capture with visible state and stop controls
- [x] Recording ≠ consent to AI assistance; separate flows
- [x] Organizer-authorization requirement communicated for interview use
      (SKILL.md "When not to use"; landing FAQ; Live copy)
- [x] Participant notice documented: MockMate does not send participant
      notification; user must tell everyone — disclosed in every release surface
- [x] No claim of verified participant consent (only local user's assertion)
- [x] Retention choices (7/30/90/keep) + encrypted-at-rest disclosures
      enforced by scripts/verify-public-release.mjs
- [ ] Physical verification that indicator shows correctly on target builds
      (device gate — VALIDATION_STATUS.md)
- [ ] Counsel review that disclosures meet each jurisdiction's recording law
- Explicitly OUT of scope by policy: defeating employer assessment controls,
  concealment of unauthorized assistance, secret third-party capture,
  guaranteed invisibility/undetectability — do not build, do not market.

## D. Security engineering checklist

- [x] No prompt/answer/credential/resume/audio logging (repo rules + code)
- [x] Atomic metering, fail-closed caps (backend/src/middleware/meter.js)
- [x] BYOK stays on device; provider data disclosures on landing
- [x] Public/commercial boundary gate (npm run verify:public-boundary)
- [x] Dependency provenance doc (docs/DEPENDENCY_PROVENANCE.md) + audit script
- [x] Secret rotation doc (docs/SECRET_ROTATION.md)
- [ ] `npm audit --omit=dev --audit-level=high` at each release (11 moderate
      vulns noted locally on 2026-12-18 — triage: dev-only or not)
- [ ] Prompt-injection resistance review of hosted routes beyond rehearsal
      (rehearsal path has explicit policy; audit others)
- [ ] Penetration test / external review before enterprise sales
- [ ] Abuse-reporting channel beyond GitHub issues (contact address)
- [ ] Privacy-preserving diagnostics policy (diagnostics.cjs exists — review
      what it emits)
- [ ] Key management review for managed provider credentials (never in repo,
      bundles, or source maps — re-verify per release)

## E. Employer-facing / assessment-integrity boundary

- MockMate targets **candidates** preparing with authorized practice.
- Employer-facing evaluation products require a **separate** legal and
  regulatory assessment (employment law, IP, bias/audit rules) — do not ship
  without it; do not imply it exists.
- Marketing copy must never suggest helping users conceal assistance from
  assessors. (Review gate: this rule in AGENTS.md + PR checklist.)

## F. Open-source licensing inventory

- Public core: MIT (LICENSE) — skills ship their own MIT LICENSE file.
- Third-party: package-lock registries verified by verify:public-boundary;
  DEPENDENCY_PROVENANCE.md tracks notable deps.
- FFmpeg licensing question remains open for local recording (release gate).
- Commercial layer: separate license, maintained outside this repository.
