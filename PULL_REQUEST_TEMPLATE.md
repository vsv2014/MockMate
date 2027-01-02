## Summary

<!-- What changed, why, and which compatibility surfaces are affected. -->

## Cross-platform contract record

Required when adding/moving/changing a `shared/` runtime contract or changing the same behavior in multiple runtimes. Complete all ten fields; use `N/A` with a reason where a platform is genuinely unaffected. For unrelated changes, state why this record is not applicable.

1. **Contract:** <!-- behavior and invariants -->
2. **Canonical owner:** <!-- runtime-neutral path and why it owns the rule -->
3. **Desktop adapter:** <!-- paths, legacy exports, and preserved behavior -->
4. **Hosted adapter:** <!-- routes/models/store and API compatibility -->
5. **Mobile adapter:** <!-- paths, exports, and secure-storage behavior -->
6. **Wire and storage compatibility:** <!-- payload versions, defaults, keys, and migrations -->
7. **Auth and privacy boundary:** <!-- identity, credentials, and allowed data -->
8. **Intentional platform differences:** <!-- differences that must not be centralized -->
9. **Verification:** <!-- canonical/adapter tests, graphs, builds, exact-head CI, and unrun gates -->
10. **Ownership and removal:** <!-- accountable owner, allowances, and removal/rollback criterion -->

## Duplication budget

- [ ] Ran `npm run verify:architecture`.
- [ ] Ran `npm run verify:duplication -- --base origin/main` (or recorded the exact base used).
- [ ] Removed new duplication instead of exempting it, or documented every allowance below and in `docs/architecture/DUPLICATION_LEDGER.md`.

<!-- For each allowance: kind, two files, full hash, owner, reason, removal criterion, and the approved-budget change. -->

## Verification

<!-- Exact commands/counts for this candidate; distinguish local, CI, mocked, packaged, and physical evidence. -->

- [ ] Focused canonical and consumer tests
- [ ] Full affected root/mobile tests and typechecks
- [ ] Required Metro graphs and Android/iOS exports
- [ ] Build/output, API smoke, and public-boundary checks
- [ ] Exact-head CI inspected after the final push

## Independent review

- Final candidate head SHA:
- Automated review link/status (Codex / CodeRabbit; pending or unavailable is not a pass):
- Actionable findings resolved or explicitly triaged:
- Separate reviewer evidence if automation unavailable:

See [review rules and activation](https://github.com/vsv2014/MockMate/blob/main/ONBOARDING.md#pull-request-reviews). Review results never authorize merging or publishing by themselves.

## Remaining gates

<!-- Hosted, physical-device, signed-package, update/rollback, and release gates that remain unrun. Keep the PR draft while required gates are open. -->
