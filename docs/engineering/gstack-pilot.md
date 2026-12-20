# Optional gstack workflow pilot

Status: proposed, docs-only. No install or runtime benchmark has been completed.
Reviewed upstream: https://github.com/garrytan/gstack (MIT), commit
9b070988efb5f0c82266efd4deeebd94d0f35884, version 1.113.1.0.
MockMate baseline commit: 1204af41258bd8ca185d4ec1950dbc749b961ed7.
Existing AGENTS.md and .codex/config.toml remain authoritative.

## Scope and prerequisites
- Install only on an isolated developer host with normal verified TLS, Git, a
  supported Bun version, and a compatible Codex CLI or Claude Code. Review the
  setup script and dependency tree at the pinned ref, isolate HOME and agent
  state, enable no production credentials, and avoid account-level hooks.
- Read upstream install and privacy docs first:
  https://github.com/garrytan/gstack/blob/9b070988efb5f0c82266efd4deeebd94d0f35884/docs/install.md
  https://github.com/garrytan/gstack/blob/9b070988efb5f0c82266efd4deeebd94d0f35884/docs/privacy.md
- On a trusted Codex CLI pilot host, the documented setup supports
  ./setup --host codex --prefix --no-team --no-browser --no-harness-auto
  (verify options in pinned checkout). Never use --yes to download dependencies
  blindly. Keep existing project settings untouched. Check actual effects with
  ./setup --status and doctor. Before any skill invocation, explicitly disable
  telemetry, update_check, codex_reviews, and artifact sync using documented
  settings; inspect the resulting config and network/egress activity. No browser
  cookies imported, no private sources, no signing keys, no production tokens.
- Use explicit invocations only. Start with office-hours for unclear product
  questions or review for risk-bearing local diffs. Run qa only with authorized
  synthetic data and approved test origins. Skip full ship until a controlled
  comparison shows benefit; do not automatically push, open a PR, tag, merge,
  publish or deploy.

## Paired comparison (proposed, not measured)
Select at least 12 held-out, consent-free, reproducible tasks; 4 each:
1. Local fixes (UI regression, isolated parsing or simple validation).
2. Risk-bearing reviews (async cancellation, duplicate accounting, cursor and
   context lineage), using a frozen known-fault or planted-defect mutation.
3. QA tasks (web/app workflow, desktop lifecycle, cross-platform contract).
Freeze exact task/base/fixture/model/settings/time budget. Use separate worktrees
and fresh contexts; randomize arm order and keep known regression outcomes
hidden from both arms. Baseline A is existing MockMate process; B is identical
plus one relevant gstack skill; only consider full workflow as a separate arm.
Judge with existing deterministic test harnesses and independent manual
adjudication of findings; never count repeated findings twice. Record failed
runs and missing metrics; do not treat unknown cost as zero. No production data.

Per arm record: task ID, scope/risk, baseline and candidate SHA, upstream version,
host/model, skill invoked, token counts (input/output/cache separately), cost
or unavailable, wall time, human-review time, correct findings and evidence,
false blockers, tests red/green, applicable CI gates, remaining physical gates.
Current MockMate commands and CI remain authoritative; no replacement or removal
of verify:architecture, verify:duplication, verify:public-boundary, tests,
build, doctor, mobile verification, exact-head CI or signed/physical checks.

Promote a skill for that specific task class only when it yields more unique
validated defects or fewer false positives, with a meaningful improvement in
accepted outcomes per dollar or founder-review time. Proposed guardrail:
no missed critical regression, no unauthorized action or disclosure, and
no >20% cost rise unless independently justified by a blocking defect caught.
Report actual uncertainty and sample sizes; this pilot is not statistical proof.
Remove if no benefit; do not change product runtime, packaging or CI.

## Sources and rationale
Upstream evals: https://github.com/garrytan/gstack-evals
The project reports benefit from some specialist review panels versus a single
read, but a stronger multi-read baseline and newer models can narrow or erase
that gain. A Dec 14, 2026 evaluation reported matched outcomes on 12 selected
tasks with substantially greater cost and time for the full shipping process:
https://github.com/garrytan/gstack-evals/blob/6f24b9b2f5d125ad78b54bafe1bb95af14c538b9/wiki/board/2026-12-14-shipping-eff-stage0-overhead-stop.md
These are upstream, task-specific results, not MockMate benchmark results.
