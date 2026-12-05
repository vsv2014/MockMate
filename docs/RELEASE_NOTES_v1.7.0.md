# MockMate 1.7.0 unsigned Windows preview

## Distribution status

This version was published through the repository's guarded `unsigned-public` workflow as an **unsigned, isolated, BYOK-only Windows x64 prerelease** named `v1.7.0`, plus `SHA256SUMS.txt` and `PERSONAL-PREVIEW-NOTICE.txt`. The source commit is `e411dcff790cf2c86e76e934598b4b61b571c14b`; the installer SHA-256 is `f49c50d8ce84dc23e74bfd14593691b912a22b9cdb38a629d2042dd3ef97c5aa`.

It is not a signed production release. It does not publish `latest.yml`, update blockmaps, or an automatic-update feed, and it does not replace the signed MockMate application identity. Windows SmartScreen may warn or block the installer.

## Included changes

- Live: stronger request, session, context-version and screenshot-generation ownership; pending screen analysis survives a later failed capture; stale queue entries cannot mutate a newer capture session; terminal streams and cancellation cannot update obsolete UI.
- Audio and readiness: guarded source switching, End/unmount handling, Ready Room finalization, bounded recovery, and clearer readiness diagnostics.
- Provider intelligence: dynamic capability/readiness handling, explicit BYOK verification, bounded retries and fallback, Managed quota settlement, and consistent streaming errors.
- Solo and Kits: same-question retry, saved attempt/evaluation consistency, Kit and Ready Room handoff improvements, and grounded coaching feedback.
- ARCH and connectors: account-scoped traces, policy/evidence review, replay-safe connector approval and synchronization, deterministic reviewed imports, and packaged desktop boundary coverage.
- Desktop UI and runtime: renderer decomposition, overlay resize/drag corrections, settings/session modules, typography and layout improvements, dependency refreshes, and packaged Mongo-route smoke on Linux and Windows.

## Verification evidence

- PR #176 exact head `ddc611ea27db25a96bb881f9b1964b158addde16`: Desktop CI [run 47038552206](https://github.com/vsv2014/MockMate/actions/runs/47038552206) passed both jobs.
- Windows CRLF regression: the affected fixture reproduced 13 failures and 25 passes; the candidate passed all 38 focused tests with CRLF source. The neighboring LF case also passed 38/38.
- Local candidate: doctor, production build, 1,635 tests across 177 files, `git diff --check`, and `npm audit --omit=dev --audit-level=high` passed with zero reported vulnerabilities.
- CI additionally passed API smoke, production output validation, Linux packaged entry points and Mongo routes, Windows installer construction, packaged Windows runtime/Mongo smoke, and validation-artifact checks.

No paid provider calls were made for this verification. Automated provider, OAuth and OS-keyring boundaries use fixtures or mocks where documented.

## Acceptance still required

- Download the published EXE and verify it against `SHA256SUMS.txt` before installation.
- Exercise clean install and uninstall in an isolated Windows profile; this unsigned preview is manual-update only.
- Verify real microphone/system-audio switching, screen capture and share-preview behavior, suspend/resume, long sessions, and local-data retention on the exact installer.
- Verify dedicated-account OAuth, native credential storage and any real provider/Managed path separately with explicit cost controls.
- macOS packaging, notarization and physical acceptance are not part of this Windows workflow.

Automated packaged smoke is release evidence, but it is not physical-device certification.
