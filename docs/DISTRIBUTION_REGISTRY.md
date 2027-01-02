# Distribution registry — Agent Skills channels

Source of truth for marketplace/channel readiness. Updated 2027-01-02 (IST).
Status values: `prepared` (artifact ready locally), `verified` (end-to-end
install verified in this environment), `blocked-external` (needs an external
action or authorization), `not-started`.

Research basis: skills.sh official docs (skills.sh/docs/faq, skills.sh/docs/customize),
vercel-labs/skills README and docs (github.com/vercel-labs/skills), Cursor plugin
docs (cursor.com/docs/skills, cursor.com/docs/reference/plugins), Agensi creator
docs (ensi.io/learn, agensi.io/docs), ANG skills directory (angskills.com),
Agent Skills specification (agentskills.io/specification), and the Cloudflare
Agent Skills Discovery draft v0.2.0 (github.com/cloudflare/agent-skills-discovery-rfc).
Re-verify before each submission — marketplace rules change.

## Channel table

| Platform | Artifact type | Install command (target) | Prereqs | Status | Verified URL | Blockers / next step |
|---|---|---|---|---|---|---|
| **skills.sh** (P0) | GitHub repo + `skills.sh.json` | `npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal` | `skills/` on default branch; CLI telemetry (anonymous install counts) drives listing | prepared | https://skills.sh (repo page appears after first tracked installs) | `skills/` is merged on `main`; listing + leaderboard activate automatically on first tracked CLI installs — no submission form |
| **ANG Skills** (P0) | GitHub repo index / publisher metadata (ingestion is controlled by ANG) | `npx skills add https://github.com/vsv2014/MockMate --skill mockmate-design-rehearsal -a claude-code` | `skills/` on default branch; ANG must ingest/refresh the entry and publisher metadata | blocked-external (repo artifacts ready; listing refresh requires authorization) | https://angskills.com/k/mockmate-vsv2014 | Rechecked 2027-01-02 (IST): HTTP 200, "No ready command", no displayed Power score, and the existing Design Round Rehearsal description. PRs #218 and #219 are merged. Live discovery index and all nine ZIP digests verified; ANG ingestion/refresh remains external. The correction draft is NOT SUBMITTED; an earlier separate re-index email was sent but no response to it was found. See "ANG listing refresh" below (new external communication requires explicit authorization) |
| **Agensi** (P0) | ZIP upload via Creator Dashboard | Agensi connector / MCP (marketplace-served) | Creator account + Creator Mode; zip with SKILL.md; passes 8-point security scan | prepared | not submitted | Submission requires authorization; submission copy removed in the docs cleanup (recoverable from git history and `docs/internal/BUSINESS_MARKETING_ARCHIVE.md`); free listing first (no payout setup needed) |
| **Claude Code** (P0) | skills CLI → `.claude/skills/`; plugin marketplace manifests | `npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal -a claude-code` or `claude plugin marketplace add vsv2014/MockMate` | manifests at `.claude-plugin/` (prepared) | prepared | n/a (not submitted to official Claude marketplace) | CLI route verified locally; `skills/` is on `main`. Official Claude plugin marketplace listing not attempted |
| **ChatGPT / Codex** (P0) | skills CLI → `.agents/skills/`, `~/.codex/skills/` | `npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal -a codex` | `skills/` on `main` | prepared | n/a | Verify live discovery on a real Codex install |
| **Cursor** (P0) | skills folder (`.cursor/skills/`, `.agents/skills/`) + plugin marketplace manifests | `npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal -a cursor`, or Customize → From GitHub Repository | `.cursor-plugin/` manifests (prepared) | prepared | n/a | `skills/` is on `main`; live Cursor GitHub import not tested in this environment |
| **GitHub Releases** (P0) | ZIP + `SHA256SUMS.txt` + `manifest.json` | download + extract into agent skills dir | `npm run skill:package` output; release creation | prepared (artifact builds) | n/a | Release creation is an external action (authorization); zip install via `skills add <zip>` is NOT supported — manual extraction route documented in skills/README.md |
| GitHub Copilot / VS Code (P1) | skills folder (`.agents/skills/`) | `npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal -a github-copilot` | push | not-started | n/a | Verify on real Copilot workspace |
| Gemini CLI (P1) | skills folder | `npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal -a gemini` | push | not-started | n/a | Verify agent key with `skills add --list` |
| OpenCode (P1) | skills folder | `npx skills add vsv2014/MockMate -a opencode` | push | not-started | n/a | |
| OpenClaw / ClawHub (P1) | ClawHub listing | `clawhub install <skill>` | ClawHub publication (external) | not-started | n/a | Research submission flow before preparing |
| Curated directories (P1): AgenticSkills.io, Suede, Claude Skills Hub | submission form + public repo | link to GitHub repo | public repo with SKILL.md + LICENSE | prepared (repo will satisfy criteria) | n/a | Submissions are external communications — require authorization; forms: agenticskills.io/submit, skills.suedeai.ai/directory/submit |
| **Agent Skill Exchange** (P0) | canonical MIT public skills folder / ZIP, source and review context | manual install into supported agent skills directory (no catalog slug asserted) | independently reviewed agent compatibility and publisher submission approval | prepared (local manual install verified; external acceptance blocked) | https://agentskillexchange.com | Actual platform agent installation/run, review and listing require authorization; never represent local extraction as marketplace verification |
| Official MCP Registry (P2) | MCP server manifest | n/a (skills ≠ MCP) | would require wrapping rehearsal as MCP server | not-started | n/a | Evaluate only if MCP demand is demonstrated |
| Microsoft Store / WinGet, Homebrew (P2) | desktop installer channels | n/a | signed desktop builds | not-started | n/a | Gated on desktop signing/physical-device work (see docs/evidence/VALIDATION_STATUS.md) |
| Google Play / Apple App Store (P2) | mobile store builds | n/a | mobile beta → store readiness | not-started | n/a | Gated on mobile beta stabilization (docs/MOBILE_BETA.md) |

## Verified facts (this environment; latest check 2027-01-01)

- `npx skills` CLI v1.13.1 (npm `skills` package, vercel-labs/skills), re-checked
  on 2027-01-01, supports `add <repo|path>`, `--skill`, `--agent`, `-g/-p`,
  `--list`, `--audit`, `remove`, `update`, `list`.
- Local-path install lifecycle verified: install → `list` → `remove` →
  reinstall, for agent `claude-code` (`.claude/skills/`).
- Local `--audit` (skills.sh security audit) passes on the starter skill; the
  later remote GitHub install skipped its audit because of rate limiting.
- Repo-root discovery verified: `npx skills add /path/to/MockMate --list`
  finds `mockmate-design-rehearsal`.
- Full GitHub URL discovery verified on 2027-01-01 with telemetry disabled:
  `npx skills add https://github.com/vsv2014/MockMate --list -y --no-telemetry`
  found the nine public `skills/*` interview skills plus the development-only
  `.agents/skills/mockmate-gstack` workflow (10 CLI results total). The
  publisher registry and discovery index intentionally cover only the nine
  public interview skills; the gstack workflow is not a standalone product skill.
- The exact ready command was install/remove verified in an isolated temporary
  project on 2027-01-01 with telemetry disabled:
  `npx skills add https://github.com/vsv2014/MockMate --skill mockmate-design-rehearsal -a claude-code -y --project --no-lockfile --no-telemetry --no-gitignore`.
  The remote security audit was skipped because GitHub rate-limited confirmation;
  this is not a claim that the remote audit passed.
- Note (updated 2026-12-22): `skills/` (9 MIT skills@1.0.0) is now merged on `main`; tagged `skills-v1.0.0` GitHub release publication remains authorization-gated. Earlier 2026-12-18 check saw `SKILLS_NO_VALID_SKILLS` prior to merging PR #194.
- `skills` CLI does **not** accept zip archives as install sources
  (`SKILLS_NO_VALID_SKILLS` for both flat and nested zips). ZIPs are a
  GitHub Releases / marketplace-upload artifact with manual-extraction
  instructions, not a CLI source.

## ANG listing refresh (external, authorization required)

The existing ANG entry is https://angskills.com/k/mockmate-vsv2014. On
2027-01-01 its install panel said "No ready command for this entry; the source
explains the install", and it did not display a power score. The comparable
mockmcp entry has a hosted MCP endpoint and an official `server.json`; that is
a different artifact type, not evidence that MockMate's skills are broken.

PR #218 was merged on main at `c31beb4`. The repository-side artifacts are now
present on main:

- `skills/registry.json`: publisher-owned metadata with exact ready commands
  for all nine skills and the documented agent IDs.
- `public/.well-known/agent-skills/index.json`: Agent Skills Discovery draft
  v0.2.0 index, with complete deterministic ZIP artifacts and SHA-256 digests.
  The production index URL was retrieved successfully on 2027-01-01 and
  returned all nine entries. The earlier sandbox ZIP download failure was
  superseded by the 2027-01-02 (IST) live byte/digest verification below. ANG
  consumption/refresh remains external.
- `npm run skills:discovery:check`: keeps those artifacts synchronized with the
  canonical `skills/*/SKILL.md` files in CI.

With authorization, request that ANG re-index or update the existing entry and
include the repository's publisher manifest and discovery index. Ask it to
verify the generated ready command rather than assuming that committing these
files automatically changes the listing. ANG's power score is described by its
benchmark page as an estimate from entry data; no agent is run, so a repository
change cannot guarantee a score, ranking, or recognition. No ANG correction-form submission or
refresh has been performed by this change.

A prepared, unsubmitted request is available at
[marketing/ang-reindex-request.md](../marketing/ang-reindex-request.md). It is a
local draft only and does not authorize or perform external communication.

### Follow-up evidence — 2027-01-02 (IST), PR #224

- Repository evidence: PR #218 merged at `c31beb46c5a9a6f805eb5bb297b7dd9a6a5e4fc1`;
  PR #219 merged at `7ca9ea75c4293d5c3ed171a6f1e7f6cf2e610a08`.
  Checked clean PR #224 head `4290de9b252bcf14d04e2354ced3612772ae79be`
  on `arena/c89e8091-mockmate`. The requested local path was not available;
  checks used an isolated worktree of that exact remote head.
- [Live discovery index](https://mock-mate-theta-nine.vercel.app/.well-known/agent-skills/index.json):
  HTTP 200, nine unique expected skills, byte-identical to the checked-in index.
  Index SHA-256: `e66e1682f1b7e9b39b0e64298230ea3bdcd1ad83fde805562334ebc20bd465e7`.
- All nine live ZIP URLs returned HTTP 200. Downloaded bytes hashed with
  SHA-256 matched the corresponding live index digest (9/9), not merely
  the local ZIPs. The prior download blocker is resolved for this check.

| Live archive (under the index directory) | Bytes | SHA-256 (actual = expected) |
|---|---:|---|
| `mockmate-arch-critique.zip` | 15953 | `65fc0d8a63cc83097b88ba505aa8cf0937a7820b464568ca39bad49448499c76` |
| `mockmate-behavioral-rehearsal.zip` | 16851 | `fe91c50e4094b758e4393768d94a612c5a432c8a49411f05b9df9fb912c579ad` |
| `mockmate-coding-practice.zip` | 19510 | `6d7cbca087d296ea46014366313abb18838f9288c84a1e8504cb307613db8b36` |
| `mockmate-design-rehearsal.zip` | 26164 | `0030bafd5a243b2629c4075d3c2712da58c99bf33fa1696fbfbc5d85121fec8f` |
| `mockmate-hld-rehearsal.zip` | 23652 | `c34a8206e8589aea95bd16c0695efc82e9fc5d2a693ac3954e07f152cf58b59b` |
| `mockmate-professional-readiness.zip` | 15506 | `760f29aa65fe442616661fa0d097998f0092441172c0f8fbd34b205e60804440` |
| `mockmate-resume-gap.zip` | 14723 | `3892a5a274982b0b053f80e12476c54bc00ddf5ae945883bc1be3ae1a3ad0f1f` |
| `mockmate-role-interview-kit.zip` | 18711 | `f70f73177907052dca73c3034022ff79ce65edcf1cf9f124543b90f89535b10f` |
| `mockmate-tech-communication.zip` | 14427 | `e1202d6dc3d2912494c8ab8155331c80755d87ce2a661bdea3473795a3417cf2` |

Local checks at the exact PR head, Node 24.24.0 / npm 11.21.3:

| Check | Outcome |
|---|---|
| `npm run skill:validate` | Passed, 9 skills |
| `npm run skills:discovery:check` | Passed, 9 skills/archives/registry fresh |
| `npm run build` | Passed (Vite 8.4.4; chunk-size warning above 550 kB) |
| `npm run verify:vite-output` | Passed, 250 assets; release metadata v1.7.0 verified offline |
| `npx --no-install vitest run scripts/generate-skill-discovery.test.js scripts/skill-package.test.js` | 2 files, 32 passed |

Locked install used `npm ci --ignore-scripts`. No Node engine warning;
npm warned about the unknown environment config `http-proxy` and deprecated
`lodash.isequal@4.5.0` and `boolean@3.2.0`. Full root suite, live agent
execution and physical-device acceptance were not run.

ANG public [entry](https://angskills.com/k/mockmate-vsv2014) returned HTTP 200
and still said “No ready command for this entry; the source explains the
install.” No displayed Power score or public Request a correction control
was observed. A separate re-index email was sent in the existing publisher
conversation on 2027-01-01 at 22:11 UTC (2027-01-02 IST); read-only review of
that thread found no subsequent ANG response as of this check. The prepared
correction-form draft remains **NOT SUBMITTED**; no new message or authenticated
ANG action was performed in this follow-up. Do not treat a sent email as an
accepted request, measured benchmark, refresh, or commercial approval.

Remaining: the owner authorized the prepared ANG correction on 2027-01-02
(IST); submission still requires an owner-supplied authenticated ANG session
and the appropriate correction control. ANG review/ingestion and an observable
listing change remain external.
If the signed-in listing does not expose Request a correction, use ANG's
official [claim workflow](https://angskills.com/studio/new?yol=sahiplen) or
[Support and contact](https://angskills.com/contact) guidance after authorization.
Do not resubmit the existing MIT skills as a paid product.

## License and commercial notes

- All channels above distribute the MIT-licensed public skill bundle; no commercial skill content is included.
- Agensi supports paid listings (creator keeps 70%, Stripe Connect). Any paid
  skill must come from the separately licensed commercial layer — never from
  this repository (see docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md).
- skills.sh leaderboard counts are anonymous aggregate install telemetry from
  the CLI; standalone skill content itself must remain telemetry-free.

## Maintenance steps (per release of a skill)

1. Bump `metadata.version` in the skill's SKILL.md (semver) and
   `.cursor-plugin/plugin.json` / `.claude-plugin/plugin.json`.
2. `npm run skill:validate && npm run skill:package`.
3. Run `npm run skills:discovery` and commit the regenerated discovery index,
   archives, and `skills/registry.json`; CI checks them with
   `npm run skills:discovery:check`.
4. Update `skills/README.md` and this registry (version column).
5. Tag + GitHub Release with `skills/dist/<skill>-<version>.zip`,
   `SHA256SUMS.txt`, `manifest.json` (external — authorization required).
6. Re-verify install command from a clean machine/agent before announcing.

## Continuation check (2027-01-02)

The nine canonical Skill manifests and both packaged agent marketplace manifests are structurally aligned. The strengthened packager rejects unexpected/nonportable files, hidden paths and symlinks before reading; the offline `node scripts/verify-partner-skill-install.mjs` check uses an independent system ZIP reader, extracts each canonical package to a fresh isolated agent skills directory, validates every byte and removes the sandbox. This checks manual installation **only**, not discovery/execution by any external agent, a publisher's eligibility, an ANG listing refresh or Agensi/Agent Skill Exchange acceptance.

Public channel references rechecked: [ANG publisher guide](https://angskills.com/earn), [ANG agent installer page](https://angskills.com/app), [Agent Skill Exchange catalog](https://github.com/agentskillexchange/skills) and [review context](https://agentskillexchange.com/how-we-verify-ai-agent-skills-safety-reliability/). No marketplace user account, publication, review submission or payouts accessed. See `PARTNER_ACCEPTANCE.md` for specific acceptance evidence and remaining gates; existing dated historical evidence is retained.

## Generated release facts

Every value below is generated from `release-metadata.json` by
`scripts/release-metadata.mjs`. Do not edit between the markers: `npm run release:check`
fails when a derived file drifts, and `npm run release:write` regenerates it.

<!-- BEGIN GENERATED: release-facts -->
_Generated from `release-metadata.json` by `scripts/release-metadata.mjs` — do not edit between markers. Run `npm run release:write`; CI (`npm run release:check`) fails on drift._

| Fact | Value |
| --- | --- |
| Source version | 1.8.0 |
| Published tag | v1.7.0 (2026-12-03) |
| Channel | unsigned Windows x64 preview |
| Installer asset | `MockMate-Personal-Preview-1.7.0-UNSIGNED.exe` |
| Installer URL | https://github.com/vsv2014/MockMate/releases/download/v1.7.0/MockMate-Personal-Preview-1.7.0-UNSIGNED.exe |
| Checksum URL | https://github.com/vsv2014/MockMate/releases/download/v1.7.0/SHA256SUMS.txt |
| SHA-256 | `f49c50d8ce84dc23e74bfd14593691b912a22b9cdb38a629d2042dd3ef97c5aa` |
| Source commit | `e411dcff790cf2c86e76e934598b4b61b571c14b` |
| Manual update | yes |
| BYOK only | yes |

| Platform | Availability |
| --- | --- |
| windows | preview |
| macos | source-only |
| linux | source-only |
<!-- END GENERATED: release-facts -->
