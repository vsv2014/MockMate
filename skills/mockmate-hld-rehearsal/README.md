# mockmate-hld-rehearsal

Structured high-level system design (HLD) interview rehearsal for any Agent
Skills-compatible agent. Runs entirely on the host agent's own model — no
MockMate Desktop, account, or network access required.

**Version:** 1.0.0 · **License:** MIT · **Contract:** 1.0.0 · **Rubric:** 1.0.0

## Install

```bash
npx skills add vsv2014/MockMate --skill mockmate-hld-rehearsal
```

User-wide: add `-g` · project-only: add `-p` · specific agent:
`-a claude-code` (etc.)

## Manual install (no CLI)

Copy this directory to your agent's skills location
(`~/.claude/skills/`, `~/.codex/skills/`, `.cursor/skills/`, …). The
directory must contain `SKILL.md` at its root.

## Use

> Run an HLD rehearsal. Senior backend, intermediate difficulty.

Flow: clarify → capacity sketch → full design → changed-scale requirement →
evidence-grounded scorecard → next exercise. See [SKILL.md](SKILL.md).

Practicing object-oriented/low-level design instead? Use
`mockmate-design-rehearsal`.

## Update / uninstall

```bash
npx skills update mockmate-hld-rehearsal
npx skills remove mockmate-hld-rehearsal
```

## Privacy

No network requests, no background processes, no telemetry — everything
stays in the conversation. See
[references/privacy-and-use.md](references/privacy-and-use.md).

## Source

Canonical source: `skills/mockmate-hld-rehearsal/` in
https://github.com/vsv2014/MockMate. Packaged artifacts come from
`node scripts/skill-package.mjs package` — never edit generated artifacts.
