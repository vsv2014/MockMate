# MockMate 1.7.1 personal test candidate

This source release is for coordinated QA, not a published or signed release. The refreshed QA branch integrates main at `1812c1319780afe38f81f54f946f7e2828e7e94a` with the non-overlapping fixes in PR #204 and the expanded model lifecycle in PR #205. Claude 5.6 remains selectable but is not promoted to the default preference without real-provider latency evidence. Use the exact commit and SHA-256 from each resulting Actions artifact. Do not redistribute provisional FFmpeg packages. The public v1.7.0 Windows preview stays the current verified download.

| Target | Test path | Acceptance still required |
| --- | --- | --- |
| Web | Web v1.7.1 is live in production at `https://mock-mate-theta-nine.vercel.app` (matches `public/product-release.json` `testCandidate.web: "production-available"`); preview deploys also run on `release/test-v1.7.1` | End-to-end prod smoke of auth, `/api/health` rewrite/endpoint routing, Managed/BYOK flows, and post-release version/availability copy |
| Windows | Isolated Personal Preview Actions artifact; unsigned and BYOK, no updater | Safe test account, clean installation, start, Solo, authorized capture, encryption and retention, uninstall/rollback |
| Android | Personal APK Actions artifact, test-signed, checksum and emulator startup gate | Real phone, startup, reconnect, permissions, clip persistence, login, companion, API configuration |
| iOS Simulator | Unsigned simulator ZIP from macOS CI; no IPA or physical phone | Simulator launch; real-device acceptance requires signed build |
| iPhone/iPad | Existing mobile-beta EAS workflow once Expo is linked and Apple signing and backend configuration are available | Device registration or TestFlight and physical checks |

Builds are not ready until the exact candidate jobs pass. Visit https://github.com/vsv2014/MockMate/actions. Windows and Android workflows run on the dedicated branch; iOS simulator builds after the mobile PR verification. The Windows isolated test artifact never publishes release or updater files. Android test signing can change between builds; back up test data and do not uninstall an existing app until its data has been safely handled. If no backend is configured, Android and simulator are launch/UI tests only. Use synthetic interview data and only record after participants agree.

For each test, record build SHA, artifact hash, device/OS, operation, result, and a redacted error or screenshot if applicable. Do not include provider keys, account credentials, transcripts or personal documents in issue reports.

Public signing and recording/license approvals are unchanged. Do not mark Windows, Android, iOS, or web as accepted until the corresponding evidence exists. After actual authorized publication update the public manifest, landing/dashboard/download pages, release notes and checksums together. The standalone Agent Skills bundle and backend retain their independent versions.
