# gstack portable development integration

Opt-in, source-only tooling for MockMate. No npm package, CI workflow,
Electron, mobile, hosted service, or global agent hook is changed. Requires
Node.js 24, Bash, standard Unix tools (including awk/grep/sed and Git), and
Python 3 or Node available to the shell. Linux verified; Windows Git Bash
and macOS need separate verification. The Node wrapper is executable via Node
even when Git does not preserve a shell executable bit.

## Run

From the checkout root:

```sh
node tools/gstack/check-command.mjs doctor
node --test tools/gstack/guard.selftest.mjs
printf '%s\n' '{"tool_name":"Bash","tool_input":{"command":"git status"}}' | node tools/gstack/check-command.mjs check
```

Pass the planned command as JSON on stdin, not shell evaluation. The
optional `cwd` must point inside the actual checkout. Supported upstream hook
names are Bash and PowerShell; the checker itself runs in Bash. Exit codes:
0 = clear (no matched warning), 3 = review, 4 = deny, 2 = unavailable.
The wrapper verifies all eight vendored Git blobs, limits input and output,
sets a timeout, and supplies isolated temporary state and a reduced
environment to the real upstream checker. It does not run the inspected
command. It performs no install or update, and records no command log.
The upstream reason is returned locally; do not submit secrets as input.

This is a heuristic, opt-in preflight, not a mandatory hook, shell parser,
sandbox, or security guarantee. A clear result is not authorization.
The checker does not detect every unsafe command or context; continue to
apply the host and MockMate rules. The doctor probes known allow/deny patterns.

## Provenance and workflow

The unchanged upstream files are from
[garrytan/gstack at 9b070988efb5f0c82266efd4deeebd94d0f35884](https://github.com/garrytan/gstack/tree/9b070988efb5f0c82266efd4deeebd94d0f35884)
(version 1.113.1.0, MIT). See vendor/LICENSE and vendor-manifest.json.
The manifest checks exact Git-blob bytes, not authenticity signatures.
Upstream references under vendor are not automatically executed. The
project-local Codex skill lives at .agents/skills/mockmate-gstack/SKILL.md;
invoke it explicitly by name on a compatible host or read it directly.
Full gstack/Bun setup, platform-specific QA and the paired outcome/cost
benchmark are not included. See docs/engineering/gstack-pilot.md for further
evaluation. Upgrade only via a reviewed PR, with exact provenance, license,
and regression evidence updated together.
