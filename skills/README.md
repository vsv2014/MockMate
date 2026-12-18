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

```bash
# Project (current workspace)
npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal
npx skills add vsv2014/MockMate --skill mockmate-hld-rehearsal
npx skills add vsv2014/MockMate --skill mockmate-role-interview-kit
npx skills add vsv2014/MockMate --skill mockmate-coding-practice
npx skills add vsv2014/MockMate --skill mockmate-arch-critique
npx skills add vsv2014/MockMate --skill mockmate-behavioral-rehearsal
npx skills add vsv2014/MockMate --skill mockmate-resume-gap
npx skills add vsv2014/MockMate --skill mockmate-tech-communication
npx skills add vsv2014/MockMate --skill mockmate-professional-readiness

# User-wide (global)
npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal -g

# Specific agent (e.g. Claude Code)
npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal -a claude-code

# All MockMate skills at once
npx skills add vsv2014/MockMate
```

> **Status note:** the GitHub-sourced command above is verified for CLI
> syntax, repository cloning, and skill discovery. It succeeds end-to-end
> once this `skills/` directory is pushed to the repository's default branch.
> Until then, install from a local checkout:
>
> ```bash
> npx skills add /path/to/MockMate/skills/mockmate-design-rehearsal
> ```

Update: `npx skills update mockmate-design-rehearsal`
Uninstall: `npx skills remove mockmate-design-rehearsal`
List: `npx skills list`

Manual install (no CLI): copy the skill directory into your agent's skills
location — `~/.claude/skills/`, `~/.codex/skills/`, `.cursor/skills/`, etc.
See the skill's own [README](mockmate-design-rehearsal/README.md).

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

## Roadmap

All nine prioritized skills are now implemented and verified (see
docs/SKILLS_ECOSYSTEM.md). New skills must meet the same packaging,
testing, and evidence requirements before being listed as available.
