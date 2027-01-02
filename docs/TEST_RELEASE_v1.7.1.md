# Historical MockMate 1.7.1 private test candidate

**This is a historical QA record for `release/test-v1.7.1`, not current `main`.** Current `main` is source version `1.8.0` and its `public/product-release.json` has no `testCandidate` object. Do not use this document to claim that v1.7.1 is deployed, coordinated with current source, or available to testers today.

The historical candidate was for coordinated QA, not a published or signed release. It included fixes in PRs #204 and #205 and connector authorization changes through `8716fc2`. Use the exact commit and SHA-256 from each resulting Actions artifact. Do not redistribute provisional FFmpeg packages. The public v1.7.0 Windows preview remains the current verified download.

| Target | Test path | Acceptance still required |
| --- | --- | --- |
| Web | Historical `release/test-v1.7.1` branch only; its branch manifest had `testCandidate.web: "production-available"`. Current `main` has no candidate metadata or v1.7.1 production claim | Historical end-to-end smoke of auth, `/api/health` rewrite/endpoint routing, Managed/BYOK flows, and version/availability copy; do not treat this as current acceptance |
| Windows | Isolated Personal Preview Actions artifact; unsigned and BYOK, no updater | Safe test account, clean installation, start, Solo, authorized capture, encryption and retention, uninstall/rollback |
| Android | Personal APK Actions artifact, test-signed, checksum and emulator startup gate | Real phone, startup, reconnect, permissions, clip persistence, login, companion, API configuration |
| iOS Simulator | Unsigned simulator ZIP from macOS CI; no IPA or physical phone | Simulator launch; real-device acceptance requires signed build |
| iPhone/iPad | Existing mobile-beta EAS workflow once Expo is linked and Apple signing and backend configuration are available | Device registration or TestFlight and physical checks |

For the historical candidate, builds were not ready until the exact candidate jobs passed. The Windows and Android workflows ran on dedicated test branches, and iOS simulator builds followed mobile PR verification; these are not current-main acceptance results. The Windows isolated test artifact never published release or updater files. Android test signing could change between builds; testers were instructed to back up data and not uninstall an existing app until its data was safely handled. With no configured backend, Android and simulator runs were launch/UI tests only. Use synthetic interview data and only record after participants agree.

For each historical test, the required record was the build SHA, artifact hash, device/OS, operation, result, and a redacted error or screenshot if applicable. Provider keys, account credentials, transcripts and personal documents must not be included in issue reports.

The historical candidate had an opt-in recording-disabled test profile through the isolated preview workflow (`recording_disabled=true` or push to `release/test-v1.7.1-no-recording`). It retained the preview identity and BYOK/local auth, excluded `ffmpeg-static` from the test dependency graph and packaged payload, disabled new local recording and MP4 export in the native controller and renderer, and retained existing-recording cleanup/playback for upgrading from earlier test builds. Its artifact name ended in `-no-recording`. It remained a private test artifact, not a current release. Historical Windows testing covered absence of Record controls, startup, sign-in, Solo/Live practice, ARCH/connectors, and upgrade/data retention. The synthetic loopback auth smoke exercised two disposable CI accounts and did not verify a hosted account service.

Public signing and recording/license approvals are unchanged. Do not mark Windows, Android, iOS, or web as accepted until the corresponding evidence exists. After actual authorized publication update the public manifest, landing/dashboard/download pages, release notes and checksums together. The standalone Agent Skills bundle and backend retain their independent versions.
