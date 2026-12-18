# Duplication budget and ledger

`scripts/verify-duplication.mjs` complements `verify:architecture`. The architecture gate checks canonical adoption and privileged imports; this gate detects newly introduced copied source.

## Detection contract

- **Exact-file pairs:** SHA-256 of the complete file bytes.
- **Block pairs:** cross-file pairs of eight normalized source lines. Leading/trailing whitespace, blank lines, and full-line comments are normalized; internal whitespace is preserved because it can be significant in literals.
- **Baseline:** pairs already present at the merge base are ignored. Only newly appearing path/hash pairs consume budget.
- **Scope:** configured first-party JS/TS source roots and entries. Generated directories, dependencies, binary assets, and same-file repeated blocks are outside this gate; they are not claimed to be duplication-free.
- **Budgets:** unapproved new exact-file pairs = **0**; unapproved new block pairs = **0**; approved new pairs = **0** unless a reviewed allowance and matching approved budget are added together. Positive unapproved-budget settings are rejected rather than allowing the policy to be weakened.

Run `npm run verify:duplication -- --base origin/main`. CI checks out and asserts the exact candidate head, uses full history, and explicitly fetches the pull request’s base ref. An explicit `--base <ref>` is required when no default base can be resolved.

## Active allowances

**None.** `scripts/duplication-budget.config.json` has an empty `allow` array and zero approved-pair budgets.

An allowance is valid only for a new finding and must contain:

| Field | Requirement |
|---|---|
| `kind` | `exact-file` or `block` |
| `files` | The exact two repository-relative paths, in either order |
| `hash` | The finding’s full SHA-256 fingerprint |
| `owner` | Accountable person/team for the intentional copy |
| `reason` | Why canonical ownership is not possible in this change |
| `removal` | Concrete criterion/action that eliminates the copy |

Also increase only the matching `approvedExactFilePairs` or `approvedBlockPairs` budget. Duplicate, malformed, over-budget, and stale allowances fail. Removing the duplication requires removing the allowance and reducing the approved budget.

## Resolution log

| Date | Finding | Resolution | Allowance |
|---|---|---|---|
| 2026-12-18 | The initial real scan found a second `createGeneration` in `src/lib/sessionGen.js`, plus copied route-server and stalled-body test blocks. | `sessionGen.js` now re-exports the canonical owner; distinct behavior moved to canonical tests; route tests use `backend/src/test-utils/createTestServer.js`; desktop/mobile share `scripts/test-utils/stalledJsonBody.js`. | None; code was deduplicated |

This log records reviewed resolutions, not a blanket exemption for historical code. New findings must be fixed or individually registered above.
