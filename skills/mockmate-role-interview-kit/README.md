# mockmate-role-interview-kit

Build a role-specific interview preparation kit from a job description and
resume: themed question bank with scoring anchors, honest resume-to-JD gap
analysis, and a prioritized prep plan. Runs entirely on the host agent's
own model — no MockMate Desktop, account, or network access required.

**Version:** 1.0.0 · **License:** MIT · **Contract:** 1.0.0

## Install

```bash
npx skills add vsv2014/MockMate --skill mockmate-role-interview-kit
```

User-wide: add `-g` · project-only: add `-p` · specific agent:
`-a claude-code` (etc.)

## Manual install (no CLI)

Copy this directory to your agent's skills location
(`~/.claude/skills/`, `~/.codex/skills/`, `.cursor/skills/`, …). The
directory must contain `SKILL.md` at its root.

## Use

> Build me a kit for this role. <paste JD> — here's my resume: <paste>

Flow: intake (≤3 questions) → parse facts → theme map → anchored question
bank → honest gap analysis → prep plan → self-review. See [SKILL.md](SKILL.md).

**Honesty contract:** every `covered` tag cites a resume quote; gaps are
JD-vs-resume facts only; invented experience is refused. See
[references/kit-structure.md](references/kit-structure.md).

Then rehearse with `mockmate-design-rehearsal` or `mockmate-hld-rehearsal`.

## Update / uninstall

```bash
npx skills update mockmate-role-interview-kit
npx skills remove mockmate-role-interview-kit
```

## Privacy

No network requests, no background processes, no telemetry — everything
stays in the conversation. See [references/privacy-and-use.md](references/privacy-and-use.md).

## Source

Canonical source: `skills/mockmate-role-interview-kit/` in
https://github.com/vsv2014/MockMate. Packaged artifacts come from
`node scripts/skill-package.mjs package` — never edit generated artifacts.
