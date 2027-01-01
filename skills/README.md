# MockMate Agent Skills

Public, MIT-licensed skills for the MockMate ecosystem. Each skill is a
standalone Agent Skills-compatible package that runs on the host agent's own
model — no MockMate Desktop, account, or subscription required.

Spec: [agentskills.io/specification](https://agentskills.io/specification)

## Available skills

| Skill | Version | Status | Description |
|---|---|---|---|
| [mockmate-design-rehearsal](mockmate-design-rehearsal/README.md) | 1.0.0 | Verified (local install lifecycle + skills.sh audit) | Structured LLD interview rehearsal: clarify → initial → changed requirement → evidence-grounded scorecard |
| [mockmate-hld-rehearsal](mockmate-hld-rehearsal/README.md) | 1.0.0 | Verified (local install lifecycle + skills.sh audit) | Structured HLD interview rehearsal: capacity sketch → full design → changed-scale requirement → evidence-grounded scorecard |
| [mockmate-role-interview-kit](mockmate-role-interview-kit/README.md) | 1.0.0 | Verified (local install lifecycle + skills.sh audit) | Role-specific interview kit: theme map, anchored question bank, honest resume-to-JD gap analysis, prep plan |
| [mockmate-coding-practice](mockmate-coding-practice/README.md) | 1.0.0 | Verified (local install lifecycle + skills.sh audit) | Coding-round practice: problem bank, edge-case enumeration, executed tests or labelled desk-check, complexity verification, review scorecard |
| [mockmate-arch-critique](mockmate-arch-critique/README.md) | 1.0.0 | Verified (local install lifecycle + skills.sh audit) | Architecture critique: 10-category failure-mode sweep, SPOF/scaling checks, severity-ranked findings quoted from your design |
| [mockmate-behavioral-rehearsal](mockmate-behavioral-rehearsal/README.md) | 1.0.0 | Verified (local install lifecycle + skills.sh audit) | Behavioral rehearsal: 8 question families, quoted feedback on structure/specificity/ownership/candor, redo, before/after scorecard |
| [mockmate-resume-gap](mockmate-resume-gap/README.md) | 1.0.0 | Verified (local install lifecycle + skills.sh audit) | Resume ↔ role gap analysis: matched/adjacent/missing/unclear table, truthful phrasing suggestions, honest upskill plan |
| [mockmate-tech-communication](mockmate-tech-communication/README.md) | 1.0.0 | Verified (local install lifecycle + skills.sh audit) | Technical communication assessment: audience fit/structure/clarity/defensibility with quotes, objection drill, before/after scorecard |
| [mockmate-professional-readiness](mockmate-professional-readiness/README.md) | 1.0.0 | Verified (local install lifecycle + skills.sh audit) | Capstone readiness check: loop map, evidence-capped dimension scores, ranked risks, dated prep plan |

## Install

### Agent-specific commands

```bash
# Claude Code (project)                     # Codex
npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal -a claude-code
                                            npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal -a codex

# Cursor                                    # OpenCode / Gemini CLI / others
npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal -a cursor
                                            npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal -a opencode
```

Omit `-a` to use the CLI's detected default. List every skill name with
`npx skills add vsv2014/MockMate --list`. Other options:

```bash
-g        # user-wide (global) install
-p        # project-only install
```

### Ready commands for skill directories

Directories such as ANG Skills generate per-agent commands from the publisher's
registry data. The canonical [registry manifest](registry.json) publishes the
exact ready command for every skill and agent, generated from `SKILL.md`
frontmatter (`npm run skills:discovery:check` keeps it fresh):

```bash
npx skills add https://github.com/vsv2014/MockMate --skill mockmate-design-rehearsal -a claude-code
npx skills add https://github.com/vsv2014/MockMate --skill mockmate-design-rehearsal -a codex
npx skills add https://github.com/vsv2014/MockMate --skill mockmate-design-rehearsal -a cursor
```

Substitute any of the nine skill names from the table above. The generator also
produces an
[Agent Skills Discovery draft v0.2.0 index](../public/.well-known/agent-skills/index.json)
for `/.well-known/agent-skills/index.json`; after deployment it is served at
`https://mock-mate-theta-nine.vercel.app/.well-known/agent-skills/index.json`.
Its archive entries have SHA-256 digests of the complete skill packages (see
[distribution registry](../docs/DISTRIBUTION_REGISTRY.md) for the external ANG
listing refresh step). The publisher registry and discovery index are artifacts
for directories to consume or refresh — committing them does not itself update
ANG Skills or skills.sh.

### All nine skills at once

```bash
npx skills add vsv2014/MockMate
```

### Status note (GitHub route)

`skills/` is on the default branch (`main`); the GitHub-sourced commands above
are verified for CLI syntax, repository cloning, skill discovery, and an
isolated starter-skill install/remove. The repository also contains an opt-in,
development-only workflow at
`.agents/skills/mockmate-gstack`; repo-wide CLI discovery can report it as a
10th skill, but it is not part of the nine public interview skills or the
publisher registry/discovery artifacts. Install from a local checkout for
offline use:

```bash
npx skills add /path/to/MockMate/skills/mockmate-design-rehearsal
```

### Version-pinned install (immutable)

Skill releases publish immutable, checksummed assets
(`skills-v<version>` GitHub Releases — see
`.github/workflows/skills-release.yml`):

```bash
# Download a pinned zip, verify, extract into your agent's skills dir
curl -LO https://github.com/vsv2014/MockMate/releases/download/skills-v1.0.0/mockmate-design-rehearsal-1.0.0.zip
curl -LO https://github.com/vsv2014/MockMate/releases/download/skills-v1.0.0/SHA256SUMS.txt
sha256sum -c SHA256SUMS.txt --ignore-missing   # macOS: shasum -a 256 -c
unzip mockmate-design-rehearsal-1.0.0.zip -d ~/.claude/skills/
```

Release assets are never overwritten; a version bump publishes a new tag.

### Update / uninstall / list

```bash
npx skills update mockmate-design-rehearsal    # update one skill
npx skills remove mockmate-design-rehearsal    # uninstall one skill
npx skills list                                # what is installed
```

### Manual install (no CLI)

Copy the skill directory into your agent's skills location —
`~/.claude/skills/`, `~/.codex/skills/`, `.cursor/skills/`,
`.agents/skills/`, etc. See the skill's own
[README](mockmate-design-rehearsal/README.md).

### Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `[SKILLS_NO_VALID_SKILLS]` on `vsv2014/MockMate` | Clone/discovery did not find a valid `SKILL.md` (cache/network failure or invalid frontmatter) | Retry with the full URL form (`npx skills add https://github.com/vsv2014/MockMate --list`), run `npm run skill:validate`, or use the local-checkout command above |
| Zip source rejected by the CLI | The CLI installs from directories/GitHub/skills.sh URLs, not zips | Extract the release zip and add the directory, or use the GitHub route |
| Skill installs but never activates | Agent does not read that skills location | Pass `-a <agent>` explicitly; check the compatibility matrix in docs/SKILLS_ECOSYSTEM.md |
| `npx skills` asks to select an agent | No detected agent config | Add `-a claude-code` (or your agent) |
| Corporate proxy blocks npm | `npx` cannot fetch the CLI | Install the CLI once (`npm i -g skills`) behind the proxy, then run `skills add …` |

## Packaging pipeline

One canonical source (`skills/<skill>/`) produces all marketplace artifacts:

```bash
npm run skill:validate   # spec validation: frontmatter, refs, license, no network/telemetry
npm run skill:package    # deterministic zip + manifest.json + SHA256SUMS.txt → skills/dist/
```

Generated artifacts (gitignored) are for GitHub Releases and marketplace
uploads. Never edit them by hand; never hand-maintain per-marketplace copies —
regenerate from the canonical source.

Note: the `skills` CLI installs from directories, GitHub repositories, and
skills.sh URLs. Zip artifacts are distributed via GitHub Releases with manual
extraction (download → extract → copy into the agent's skills directory).

## Boundary

This directory is part of the MIT-licensed public core. Separately licensed
commercial skill packages live outside this repository — see
[docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md](../docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md).
The packaging pipeline refuses non-MIT licenses and network-capable skill
content; `npm run verify:public-boundary` enforces repository-level rules.

## Evidence & limits (what is and is not verified)

**Verified automatically on every PR** (`.github/workflows/skills-ci.yml`):

- Spec validation: frontmatter, reference resolution, MIT license
  consistency, and a static network/telemetry pattern scan — this scan is
  the evidence behind the "no network requests" claim (static analysis of
  skill content, not runtime tracing).
- Deterministic packaging (double-build diff), aggregate manifest
  coverage, and a credential-pattern scan of release assets.
- **Agent-tooling execution:** the real `skills` CLI installs every skill
  into a clean directory, verifies `SKILL.md`, lists, and removes it
  (`install-smoke` job).
- Marketplace manifest structure tests: Claude Code ownership metadata,
  Cursor plugin configuration, skills.sh groupings, and the Agent Plugins
  root manifest.

**Verified manually (dated 2026-12-18):** install → list → remove with
`--audit` on Claude Code, Codex, and Cursor from local checkouts.

**Verified manually (dated 2027-01-01):** full GitHub URL discovery and an
isolated starter-skill install/remove with telemetry disabled. The remote
security audit was skipped because GitHub rate-limited confirmation; the local
`--audit` result above is the passing audit evidence.

**Not verified (stated honestly):**

- Live LLM agent runs of skill content are manual evidence, not automated
  tests.
- "Prompt-injection handling" in skills is a documented instruction for
  the agent, **not a tested security guarantee** — no adversarial
  injection evaluation has been run.
- OS coverage: Linux sandbox only; no physical Windows/macOS device runs
  for skills (skills are platform-independent markdown, but this is not
  device-tested evidence).
- Compatibility with agents beyond those listed above follows the shared
  Agent Skills standard; it is not individually tested.

## Roadmap

All nine prioritized skills are now implemented and verified (see
docs/SKILLS_ECOSYSTEM.md). New skills must meet the same packaging,
testing, and evidence requirements before being listed as available.
