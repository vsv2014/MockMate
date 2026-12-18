# mockmate-arch-critique

Structured architecture critique: restate → 10-category failure-mode sweep
→ SPOF & scaling checks → severity-ranked findings anchored to quotes
from your own design → ranked recommendations. Runs entirely on the host
agent's own model — no MockMate Desktop, account, or network access
required.

**Version:** 1.0.0 · **License:** MIT · **Contract:** 1.0.0

## Install

```bash
npx skills add vsv2014/MockMate --skill mockmate-arch-critique
```

User-wide: add `-g` · project-only: add `-p` · specific agent:
`-a claude-code` (etc.)

## Manual install (no CLI)

Copy this directory to your agent's skills location
(`~/.claude/skills/`, `~/.codex/skills/`, `.cursor/skills/`, …). The
directory must contain `SKILL.md` at its root.

## Use

> Critique this architecture. <paste RFC/diagram description>

Flow: intake → restatement (confirmed) → full sweep (no silent skips) →
SPOF/scaling → calibrated findings with evidence quotes → top 3–5
recommendations → self-review footer. See [SKILL.md](SKILL.md).

**Fidelity contract:** every finding quotes your design or is labelled an
absence finding; invented components are invalidated and noted. Designing
from scratch? Use `mockmate-hld-rehearsal` instead.

## Update / uninstall

```bash
npx skills update mockmate-arch-critique
npx skills remove mockmate-arch-critique
```

## Privacy

No network requests, no background processes, no telemetry — everything
stays in the conversation. See
[references/privacy-and-use.md](references/privacy-and-use.md).

## Source

Canonical source: `skills/mockmate-arch-critique/` in
https://github.com/vsv2014/MockMate. Packaged artifacts come from
`node scripts/skill-package.mjs package` — never edit generated artifacts.
