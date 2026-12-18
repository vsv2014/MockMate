# mockmate-resume-gap

Resume ↔ role gap analysis: matched skills with resume evidence, missing
skills with JD citations, truthful phrasing suggestions for experience
that exists but is buried, and a time-boxed upskill plan. Runs entirely on
the host agent's own model — no MockMate Desktop, account, or network
access required.

**Version:** 1.0.0 · **License:** MIT · **Contract:** 1.0.0

## Install

```bash
npx skills add vsv2014/MockMate --skill mockmate-resume-gap
```

User-wide: add `-g` · project-only: add `-p` · specific agent:
`-a claude-code` (etc.)

## Manual install (no CLI)

Copy this directory to your agent's skills location
(`~/.claude/skills/`, `~/.codex/skills/`, `.cursor/skills/`, …). The
directory must contain `SKILL.md` at its root.

## Use

> What am I missing for this role? <paste JD> — resume: <paste>

Flow: parse facts → match table (matched / adjacent / missing / unclear)
→ truthful phrasing (each quoting its source line) → upskill plan →
self-review. See [SKILL.md](SKILL.md).

**Honesty contract:** nothing inferred on the resume side; embellishment
refused; adjacency always bridged explicitly. For the interview prep kit
itself, use `mockmate-role-interview-kit`.

## Update / uninstall

```bash
npx skills update mockmate-resume-gap
npx skills remove mockmate-resume-gap
```

## Privacy

No network requests, no background processes, no telemetry — everything
stays in the conversation. See
[references/privacy-and-use.md](references/privacy-and-use.md).

## Source

Canonical source: `skills/mockmate-resume-gap/` in
https://github.com/vsv2014/MockMate. Packaged artifacts come from
`node scripts/skill-package.mjs package` — never edit generated artifacts.
