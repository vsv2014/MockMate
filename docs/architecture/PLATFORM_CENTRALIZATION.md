# Platform centralization procedure

Use this procedure when the same rule exists in two or more runtimes. It is a migration process, not permission to rewrite unrelated programme work.

## 1. Write the contract record

Complete all ten fields in [the PR template](../../PULL_REQUEST_TEMPLATE.md#cross-platform-contract-record). Identify the canonical behavior, every adapter, wire/storage compatibility, auth/privacy limits, intentional platform differences, evidence, and removal ownership before moving code.

## 2. Choose the smallest canonical owner

Prefer an existing `shared/` module with the same responsibility. Create a new module only when no owner exists. Include runtime declarations and focused canonical tests. Do not import Node builtins, Electron, Mongo, provider SDKs, SecureStore, or other privileged implementations into that owner.

## 3. Preserve each consumer surface

Change consumers to delegate or re-export while retaining their existing names and result shapes. Add the consumer to `scripts/architecture-boundaries.config.json` and forbid the old duplicated declaration where practical. A compatibility re-export must have an identity or behavior test.

## 4. Resolve platform mechanics explicitly

- **Desktop/CommonJS:** verify the Electron main-process module format and packaged ASAR inclusion; a Vite renderer build is insufficient.
- **Mobile/Metro:** keep repository `watchFolders` and resolution configuration intact, then run both platform graphs and real exports.
- **Hosted API:** compare old/new payloads, defaults, validation errors, and persistence behavior; do not silently widen hosted fields.
- **Secure storage:** preserve compare-and-set ordering, replacement-login fencing, and distinct restore/delete failure semantics.

## 5. Remove duplication rather than registering it

Run:

```sh
npm run verify:architecture
npm run verify:duplication -- --base origin/main
```

The duplication gate compares the working tree with the merge base. New byte-identical source-file pairs and new cross-file eight-line normalized block pairs fail at the configured zero budget. If a rare intentional copy is unavoidable, register the exact pair with reason, owner, and removal criterion, increase only the corresponding approved budget, and record it in [the duplication ledger](DUPLICATION_LEDGER.md). Stale allowances fail.

## 6. Prove behavior at every affected surface

Run canonical and adapter tests first, then the full root suite, mobile typecheck/tests/graphs, both Expo exports, build/output, API smoke, and public-boundary checks as applicable. Record commands and exact counts for the candidate tree. Push only the current branch and inspect exact-head CI; do not carry forward an earlier head’s result.

## 7. Keep acceptance honest

Static scans and mocked tests do not establish hosted provider behavior, physical capture, OS keystore behavior, signed installation, or release readiness. Leave those gates open in the PR and continuation record until exact-candidate evidence exists.
