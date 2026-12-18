# mockmate-coding-practice

Honest coding-interview practice rounds: problem selection, attempt,
edge-case enumeration, test execution (or labelled desk-check), complexity
verification, and an evidence-grounded review scorecard. Runs on the host
agent's own model — no MockMate Desktop, account, or network access
required.

**Version:** 1.0.0 · **License:** MIT · **Contract:** 1.0.0

## Install

```bash
npx skills add vsv2014/MockMate --skill mockmate-coding-practice
```

User-wide: add `-g` · project-only: add `-p` · specific agent:
`-a claude-code` (etc.)

## Manual install (no CLI)

Copy this directory to your agent's skills location
(`~/.claude/skills/`, `~/.codex/skills/`, `.cursor/skills/`, …). The
directory must contain `SKILL.md` at its root.

## Use

> Practice coding — medium graphs, Python.

Flow: problem (user-named or from the 6-problem bank) → your attempt →
your edge-case list → run tests or desk-check (labelled) → complexity
check → scorecard with exact quotes → next problem. See [SKILL.md](SKILL.md).

**Requirements:** execution mode needs an agent that can run programs;
read-only agents get explicit desk-check mode. Code runs locally with your
agreement — nothing is uploaded.

**Integrity:** practice rounds only — hints over pre-solves for graded
assignments.

## Update / uninstall

```bash
npx skills update mockmate-coding-practice
npx skills remove mockmate-coding-practice
```

## Privacy

No network requests, no background processes, no telemetry — everything
stays in the conversation. See
[references/privacy-and-use.md](references/privacy-and-use.md).

## Source

Canonical source: `skills/mockmate-coding-practice/` in
https://github.com/vsv2014/MockMate. Packaged artifacts come from
`node scripts/skill-package.mjs package` — never edit generated artifacts.
