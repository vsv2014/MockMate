# mockmate-professional-readiness

Capstone readiness check before a final interview loop: map the loop,
score every dimension with evidence-capped calibration (unproven stays
mid, unknowns never round up), rank concrete risks, and produce a dated,
verifiable prep plan that routes practice to the specialist skills. Runs
entirely on the host agent's own model — no MockMate Desktop, account, or
network access required.

**Version:** 1.0.0 · **License:** MIT · **Contract:** 1.0.0

## Install

```bash
npx skills add vsv2014/MockMate --skill mockmate-professional-readiness
```

User-wide: add `-g` · project-only: add `-p` · specific agent:
`-a claude-code` (etc.)

## Manual install (no CLI)

Copy this directory to your agent's skills location
(`~/.claude/skills/`, `~/.codex/skills/`, `.cursor/skills/`, …). The
directory must contain `SKILL.md` at its root.

## Use

> Am I ready for my loop? Role: senior backend, 4 rounds, date is in 12 days.

Flow: batched self-assessment (≤6 questions) → loop map → calibrated
scores (evidence-capped, `unknown` preserved) → ranked risks with routing
skills → day-by-day plan incl. rest/logistics → honesty footer. See
[SKILL.md](SKILL.md).

**Honesty contract:** no outcome guarantees; scores estimate
preparedness only. No company-confidential content requested.

## Update / uninstall

```bash
npx skills update mockmate-professional-readiness
npx skills remove mockmate-professional-readiness
```

## Privacy

No network requests, no background processes, no telemetry — everything
stays in the conversation. See
[references/privacy-and-use.md](references/privacy-and-use.md).

## Source

Canonical source: `skills/mockmate-professional-readiness/` in
https://github.com/vsv2014/MockMate. Packaged artifacts come from
`node scripts/skill-package.mjs package` — never edit generated artifacts.
