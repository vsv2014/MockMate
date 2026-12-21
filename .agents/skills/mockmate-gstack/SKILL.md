---
name: mockmate-gstack
description: Opt-in MockMate development workflow using gstack's pinned careful command checker and portable review references. Use when explicitly asked for gstack, command preflight, or a gstack-style risk-bearing code review.
---

# MockMate gstack (portable, opt-in)

Read the root AGENTS.md first. Existing tool authorization, architecture,
test, privacy, and release gates remain authoritative. This is not a full
gstack install and does not register hooks, change permissions, create
subagents, contact other providers, or publish anything.

## Command preflight

From the repository root run `node tools/gstack/check-command.mjs doctor`.
If unavailable, disclose it and fall back to the existing project workflow.
For an explicitly requested command preflight, pass a JSON object on stdin
to `node tools/gstack/check-command.mjs check`; e.g.:

```sh
printf '%s\n' '{"tool_name":"Bash","tool_input":{"command":"git status"}}' | node tools/gstack/check-command.mjs check
```

Use the same planned command text and real checkout cwd, without credentials
or secrets. The checker never executes that command. Interpret exit codes:
0 = no pattern matched, 3 = review needed, 4 = upstream advises deny,
2 = unavailable. Stop that proposed action on 3 or 4 until it is replaced
by a safer alternative or resolved under the existing authorization rules;
do not treat 0 as permission to execute. It is regex-based advisory tooling,
not a shell interpreter, access-control boundary or substitute for judgment.

## Review (instruction-only)

Read these exact pinned upstream references before reviewing a risky diff:
- `tools/gstack/vendor/agents-digest/gstack-AGENTS.md`
- `tools/gstack/vendor/review/checklist.md`
- `tools/gstack/vendor/review/references/blocker-gate.md`

Select applicable checks, compare the exact base and candidate, inspect
callers and cross-runtime contracts, and run focused local verification.
Prioritize only findings supported by a concrete failing scenario, path/line,
and evidence; distinguish blockers, non-blockers, and unverified risks.
For every blocker identify the minimum reproduction, proposed fix, and
regression check. Do not invent evidence or claim full upstream review
execution. Follow MockMate's actual required checks and report unrun gates.
Do not automatically modify, push, merge, deploy, or request outside-model
reviews. Any changes or external actions require the existing authorization
for that scope.

For a product-scoping request, use the digest as a portable reference:
identify the real user, their problem, cheapest test, success metric, and
smallest scope; do not represent this as the full gstack office-hours skill.
