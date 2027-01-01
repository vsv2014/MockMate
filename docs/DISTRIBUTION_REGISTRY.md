# Distribution registry — Agent Skills channels

Source of truth for marketplace/channel readiness. Updated 2026-12-18.
Status values: `prepared` (artifact ready locally), `verified` (end-to-end
install verified in this environment), `blocked-external` (needs an external
action or authorization), `not-started`.

Research basis: skills.sh official docs (skills.sh/docs/faq, skills.sh/docs/customize),
vercel-labs/skills README and docs (github.com/vercel-labs/skills), Cursor plugin
docs (cursor.com/docs/skills, cursor.com/docs/reference/plugins), Agensi creator
docs (ensi.io/learn, agensi.io/docs), ANG skills directory (angskills.com),
Agent Skills specification (agentskills.io/specification). Re-verify before each
submission — marketplace rules change.

## Channel table

| Platform | Artifact type | Install command (target) | Prereqs | Status | Verified URL | Blockers / next step |
|---|---|---|---|---|---|---|
| **skills.sh** (P0) | GitHub repo + `skills.sh.json` | `npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal` | `skills/` on default branch; CLI telemetry (anonymous install counts) drives listing | prepared | https://skills.sh (repo page appears after first tracked installs) | `skills/` is merged on `main`; listing + leaderboard activate automatically on first tracked CLI installs — no submission form |
| **ANG Skills** (P0) | GitHub repo index (angskills.com indexes from GitHub/open datasets) | `npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal` | Skill discoverable in repo (verified via `--list`) | prepared (listing fix external) | Existing ANG listing (external property) | Existing listing lacks install command; ANG generates commands from publisher registry data. `skills/` is on `main`: request listing refresh/update with the verified command (external communication — requires authorization) |
| **Agensi** (P0) | ZIP upload via Creator Dashboard | Agensi connector / MCP (marketplace-served) | Creator account + Creator Mode; zip with SKILL.md; passes 8-point security scan | prepared | not submitted | Submission requires authorization; copy ready in `marketing/agensi-submission.md`; free listing first (no payout setup needed) |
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

## Verified facts (this environment, 2026-12-18)

- `npx skills` CLI v1.11.0 (npm `skills` package, vercel-labs/skills) supports
  `add <repo|path>`, `--skill`, `--agent`, `-g/-p`, `--list`, `--audit`, `remove`,
  `update`, `list`.
- Local-path install lifecycle verified: install → `list` → `remove` →
  reinstall, for agent `claude-code` (`.claude/skills/`).
- `--audit` (skills.sh security audit) passes on the starter skill.
- Repo-root discovery verified: `npx skills add /path/to/MockMate --list`
  finds `mockmate-design-rehearsal`.
- Note (updated 2026-12-22): `skills/` (9 MIT skills@1.0.0) is now merged on `main`; tagged `skills-v1.0.0` GitHub release publication remains authorization-gated. Earlier 2026-12-18 check saw `SKILLS_NO_VALID_SKILLS` prior to merging PR #194.
- `skills` CLI does **not** accept zip archives as install sources
  (`SKILLS_NO_VALID_SKILLS` for both flat and nested zips). ZIPs are a
  GitHub Releases / marketplace-upload artifact with manual-extraction
  instructions, not a CLI source.

## License and commercial notes

- All channels above distribute the MIT-licensed public starter skill only.
- Agensi supports paid listings (creator keeps 70%, Stripe Connect). Any paid
  skill must come from the separately licensed commercial layer — never from
  this repository (see docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md).
- skills.sh leaderboard counts are anonymous aggregate install telemetry from
  the CLI; standalone skill content itself must remain telemetry-free.

## Maintenance steps (per release of a skill)

1. Bump `metadata.version` in the skill's SKILL.md (semver) and
   `.cursor-plugin/plugin.json` / `.claude-plugin/plugin.json`.
2. `npm run skill:validate && npm run skill:package`.
3. Update `skills/README.md` and this registry (version column).
4. Tag + GitHub Release with `skills/dist/<skill>-<version>.zip`,
   `SHA256SUMS.txt`, `manifest.json` (external — authorization required).
5. Re-verify install command from a clean machine/agent before announcing.


## Continuation check (2027-01-02)

The nine canonical Skill manifests and both packaged agent marketplace manifests are structurally aligned. The strengthened packager rejects unexpected/nonportable files, hidden paths and symlinks before reading; the offline `node scripts/verify-partner-skill-install.mjs` check uses an independent system ZIP reader, extracts each canonical package to a fresh isolated agent skills directory, validates every byte and removes the sandbox. This checks manual installation **only**, not discovery/execution by any external agent, a publisher's eligibility, an ANG listing refresh or Agensi/Agent Skill Exchange acceptance.

Public channel references rechecked: [ANG publisher guide](https://angskills.com/earn), [ANG agent installer page](https://angskills.com/app), [Agent Skill Exchange catalog](https://github.com/agentskillexchange/skills) and [review context](https://agentskillexchange.com/how-we-verify-ai-agent-skills-safety-reliability/). No marketplace user account, publication, review submission or payouts accessed. See `PARTNER_ACCEPTANCE.md` for specific acceptance evidence and remaining gates; existing dated historical evidence is retained.
