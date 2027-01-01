# Agent Skills

Standalone MockMate skills run inside your own AI agent (Claude Code, Codex, Cursor, and similar) — **no MockMate desktop app or account required**. Skill content is MIT-licensed and makes no network requests of its own.

## Install

```bash
npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal
```

Swap the `--skill` value for any skill in the index. From a local checkout, point the same command at `./skills/mockmate-design-rehearsal`.

## The nine skills

| Skill | What it rehearses |
| --- | --- |
| Design rehearsal | Low-level design: clarify → initial design → changed requirement → scorecard |
| HLD rehearsal | High-level system design |
| Role interview kit | Building a role-specific preparation kit |
| Coding practice | Coding interview practice |
| Architecture critique | Critiquing an architecture proposal |
| Behavioral rehearsal | Behavioral interview stories |
| Resume gap | Résumé gaps against a target role |
| Technical communication | Explaining technical work clearly |
| Professional readiness | Readiness review across the preparation line |

## Validate and package

Skill work is independent of desktop release blockers:

```bash
npm run skill:validate   # spec + safety validation
npm run skill:package    # deterministic zip + manifest to skills/dist/
```

> [!NOTE]
> GitHub-sourced install activates once `skills/` is on the default branch; each skill is verified locally (validator, packaging pipeline, install lifecycle, and security audit).

Full index, update/uninstall commands, and per-route verification status: [Skills index](../../skills/README.md) · [Skills ecosystem](../SKILLS_ECOSYSTEM.md).
