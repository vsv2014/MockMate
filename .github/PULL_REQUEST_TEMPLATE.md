## Problem and resulting behavior

Describe the concrete trigger, prior behavior, and behavior after this change.

## Evidence

- Candidate commit:
- Failing regression before the fix:
- Focused checks after the fix:
- Full test/build checks:

## Independent review

- Final candidate head SHA:
- Automated review link/status (Codex / CodeRabbit; pending or unavailable is not a pass):
- Actionable findings resolved or explicitly triaged:
- Separate reviewer evidence if automation unavailable:

See [review rules and activation](https://github.com/vsv2014/MockMate/blob/main/ONBOARDING.md#pull-request-reviews). Review results never authorize merging or publishing by themselves.

## Risk and release gates

- [ ] Existing files and harnesses were extended instead of replaced.
- [ ] Provider/model compatibility was checked when applicable.
- [ ] Auth, secrets, diagnostics, uploads, metering, and local-data boundaries were reviewed.
- [ ] Windows/macOS physical checks are recorded when desktop behavior or packaging changed.
- [ ] Hosted deployment and rollback evidence are linked when deployment behavior changed.
- [ ] Any remaining planned or unverified work is stated explicitly.

Do not mark a release ready from source tests alone.
