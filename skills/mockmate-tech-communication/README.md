# mockmate-tech-communication

Technical communication assessment for design reviews, RFCs, and talks:
audience fit, structure, clarity, defensibility — scored with exact quotes
from your artifact, stress-tested in an objection drill, then revised to a
before/after scorecard. Runs entirely on the host agent's own model — no
MockMate Desktop, account, or network access required.

**Version:** 1.0.0 · **License:** MIT · **Contract:** 1.0.0

## Install

```bash
npx skills add vsv2014/MockMate --skill mockmate-tech-communication
```

User-wide: add `-g` · project-only: add `-p` · specific agent:
`-a claude-code` (etc.)

## Manual install (no CLI)

Copy this directory to your agent's skills location
(`~/.claude/skills/`, `~/.codex/skills/`, `.cursor/skills/`, …). The
directory must contain `SKILL.md` at its root.

## Use

> Review this design-review doc. Audience: staff engineers. <paste artifact>

Flow: restate (confirmed) → scored criteria with quotes → objection drill
(3–5 tough questions from your own claims) → revise → before/after
scorecard. See [SKILL.md](SKILL.md).

**Scope:** grades how it reads and holds up — not whether the architecture
is right (use `mockmate-arch-critique` for that). No invented metrics or
citations; `[evidence needed]` slots instead.

## Update / uninstall

```bash
npx skills update mockmate-tech-communication
npx skills remove mockmate-tech-communication
```

## Privacy

No network requests, no background processes, no telemetry — everything
stays in the conversation. See
[references/privacy-and-use.md](references/privacy-and-use.md).

## Source

Canonical source: `skills/mockmate-tech-communication/` in
https://github.com/vsv2014/MockMate. Packaged artifacts come from
`node scripts/skill-package.mjs package` — never edit generated artifacts.
