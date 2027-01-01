# Mobile companion

MockMate's mobile companion is in **private beta**. There is no general store release yet, and a physical iPhone build requires Apple signing/provisioning.

## Current status

| Surface | Status |
| --- | --- |
| Android | Test-signed APK artifacts from CI; not a store release |
| iOS | Unsigned simulator builds only; physical devices need signing |
| Desktop + web | The primary surfaces — see [Get MockMate](getting-started.md) |

Version numbers move together across desktop, web, mobile app metadata, and lockfiles for coordinated QA. The published v1.7.0 Windows installer remains unchanged by test candidates.

## Running the mobile project

```bash
npm --prefix mobile ci
npm run mobile:start
npm run mobile:verify   # typecheck + domain tests
```

## Device gates

Physical-device acceptance — permissions, audio, capture behaviour, and upgrades — is tracked in the [validation record](../evidence/VALIDATION_STATUS.md). Do not treat a green CI run as proof a physical device build works.

> [!WARNING]
> If you are evaluating MockMate today, use the Windows preview or the web app. Treat mobile as a beta surface for testers, not a production companion.

Setup and device gates: [Mobile beta](../MOBILE_BETA.md). Earlier planning notes are historical: [Mobile app plan](../MOBILE_APP_PLAN.md).
