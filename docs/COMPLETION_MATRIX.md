# Phase Zero — Evidence-based completion matrix (2026-12-18)

Evidence-based classification of the 2026-12-18 mega-brief against fresh
repo inspection. **Docs, mockups, planned work, and passing unit tests are
not counted as commercial capability.** Status key:

- **IV** implemented-verified — code + real execution evidence (CI job,
  local run at exact commit, real machine) cited in the row
- **IU** implemented-unverified — code exists; no independent execution
  evidence yet (or only unit-level)
- **P** partial — some of the requirement shipped
- **M** missing — nothing shipped
- **EB** externally-blocked — requires an external party (certificate
  authority, store review, founder input, user authorization)
- **NLN** no-longer-necessary — requirement superseded or inapplicable

Evidence anchors: branch `arena/79992db5-mockmate`, PR **#194** (all 6
checks green at `396b491`+; verify, verify-skills, verify-desktop,
windows-tests, install-smoke, Vercel), local gates at HEAD: **1,975 tests
/ 213 files** on Node 24.19.0, `build` ✓, `verify:public-boundary` ✓,
`verify-public-release` ✓, `skill:validate` 9 ✓, `skill:package` 9 ✓.

| # | Requirement | Status | Evidence / gap |
|---|---|---|---|
| 0 | Evidence-based completion matrix | **IV** | this document; sources = fresh inspection 2026-12-18 |
| 4 | Nine skills: spec, IDs, rubrics, evidence scoring, privacy, standalone | **IV** | `skills/*` v1.0.0; `skill:validate` 9 ✓; contract tests in `scripts/skill-package.test.js` (24/24); lifecycle install→list→remove verified on Claude Code, Codex, Cursor |
| 4 | PR #194 review findings (10 items) | **IV** | commits `36e9f3e` (manifests, packaging safety, release workflow, honest claims), `2ce7060` (questionnaire), `396b491` (Windows CI fix); CI green |
| 4 | Free→desktop path, no forced account | **IV** | skills install without account; landing/README state BYOK and no-account paths |
| 5 | Universal distribution + per-channel status labels | **P** | `skills/README.md` matrix (Claude Code/Codex/Cursor = officially-supported+CLI-verified; skills.sh/Agent-Plugins = shared-standard; Opencode/Gemini/VS Code = standard-not-verified; Agensi/Angskills = prepared-not-submitted; marketplace listings = not-submitted). Gap: no submitted/published listings yet (authorization-gated) |
| 5 | No dead ends, agent copy, version pin, upgrade/uninstall, troubleshooting | **IV** | skills README install/upgrade/uninstall/troubleshooting sections; skills hub generator; `SKILLS_NO_VALID_SKILLS` documented |
| 6 | Skills release engineering end-to-end | **IU** | `.github/workflows/skills-release.yml` (staging→scan→deterministic double-build→immutable release→artifacts→SHA256→attestations→manual gate; never publishes from PRs/push/forks). Not yet exercised: no `skills-v*` tag cut (release is authorization-gated) |
| 6 | PR validation + execution tests | **IV** | `.github/workflows/skills-ci.yml` (validate, package, diff-stability, data-freshness) + `install-smoke` job executing real installs — passing on GitHub |
| 6 | Independent versioning from desktop/mobile | **IV** | skills bundle v1.0.0 vs desktop v1.7.0 vs mobile beta; separate tag namespace `skills-v*` |
| 7 | Desktop/mobile distribution audit | **P** | `public/download.html` states verified facts (Win x64 unsigned preview exists; ARM64/macOS/Linux/Android honestly marked). Signing/notarization/store listings = **EB** (certificate + store accounts require authorization/funds); no bypass claimed |
| 8 | Website pages, consolidation, no empty routes | **P** | shipped: `/` (landing), `/skills.html`, `/download.html`, `/demo.html`, `/investors.html`, `/roadmap.html`, `/pricing.html`, `/trust.html`, `/changelog.html`, `/dashboard.html`, auth pages. Consolidated-away (intentional): Partners/Developers/Research/Docs/About/Contact → repo docs + investors page + footer links; Terms → draft in `docs/`, not published as legal advice |
| 8 | Searchable skills hub + install generator | **IV** | `public/skills.html` + `scripts/generate-skills-data.mjs` (frontmatter-sourced, CI freshness-checked) |
| 8 | Download page: OS detect, checksums, signature status | **IV** | `public/download.html` (navigator detection + manual override, real asset names, SHA256 verify steps, unsigned-preview badges) |
| 8 | Genuinely functional zero-install demo | **IV** | `public/demo.html` interactive walkthrough; banner states no AI runs in browser; scorecard is the skill's published worked example — no simulated user scores |
| 9 | Public investor section | **IV** | `public/investors.html` (positioning, verified dated stats, not-claiming box, inquiry pathway); founder story detail = **EB** (founder approval; questionnaire QB) |
| 10 | Private fundraising package + questionnaire | **P** | `docs/fundraising/` (6 drafts, 0 `[FILL]`) + `FOUNDER_QUESTIONNAIRE.md` (§A pre-filled, §B founder-only, §C researched). Private answers + deck assembly = **EB** (founder input); YC deadline verified 2026-12-18 (Feb 15, 2027). Submission/contacts: **authorization-gated — never initiated** |
| 11 | Investor/partner discovery | **IV** | `docs/fundraising/INVESTOR_DISCOVERY.md` (accelerators, India AI/dev-tools, OSS-thesis, workforce/edtech, with sources + dates; contact = 0, gated) |
| — | MIT core vs commercial boundary | **IV** | `verify:public-boundary` green; `docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md`; no proprietary paths in public tree |
| — | Honest-claims posture | **IV** | claims rewrite in `36e9f3e`; landing/README/skills carry dated limits; no fabricated metrics anywhere (grep audits) |
| — | Merge PR #194 | **IV** | merged by user authorization this session (`gh pr merge`) — see git log |

Not counted as capability: any row marked P/IU/EB above, marketing drafts
(`marketing/*` — prepared, not submitted), and passing unit tests without
real-platform execution.
