# mockmate-behavioral-rehearsal

Behavioral/HR interview rehearsal: rotating question families, your own
answer, structured feedback on structure/specificity/ownership/candor with
exact quotes, an improved redo, and a before/after scorecard. Runs entirely
on the host agent's own model — no MockMate Desktop, account, or network
access required.

**Version:** 1.0.0 · **License:** MIT · **Contract:** 1.0.0

## Install

```bash
npx skills add vsv2014/MockMate --skill mockmate-behavioral-rehearsal
```

User-wide: add `-g` · project-only: add `-p` · specific agent:
`-a claude-code` (etc.)

## Manual install (no CLI)

Copy this directory to your agent's skills location
(`~/.claude/skills/`, `~/.codex/skills/`, `.cursor/skills/`, …). The
directory must contain `SKILL.md` at its root.

## Use

> Practice behavioral — senior backend role.

Flow: question (8 families, rotated) → your answer → feedback with quoted
lines → redo → before/after scorecard → next question. See [SKILL.md](SKILL.md).

**Honesty contract:** no invented metrics or stories — feedback sharpens
your true details; fabrication requests are refused. Experiences are never
persisted; the scorecard quotes only your answer.

## Update / uninstall

```bash
npx skills update mockmate-behavioral-rehearsal
npx skills remove mockmate-behavioral-rehearsal
```

## Privacy

No network requests, no background processes, no telemetry — everything
stays in the conversation. See
[references/privacy-and-use.md](references/privacy-and-use.md).

## Source

Canonical source: `skills/mockmate-behavioral-rehearsal/` in
https://github.com/vsv2014/MockMate. Packaged artifacts come from
`node scripts/skill-package.mjs package` — never edit generated artifacts.
