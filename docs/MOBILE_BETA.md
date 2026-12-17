# MockMate mobile beta runbook

The iOS and Android client is private-beta source at mobile version `1.5.0`, using Expo SDK 58, React 19.3.0, React Native 0.88.2 and TypeScript 7. The mobile version is tracked independently of desktop. [Mobile package](../mobile/package.json) · [Expo app configuration](../mobile/app.json)

Mobile supports interview preparation, practice and assistance permitted by the assessment. Capture is limited to user-initiated microphone clips.

## Current source capabilities

- Email/password sign-in stores the issued token in OS-backed SecureStore and opens Prepare, History, Duo and Account. An authenticated `401` clears the session and returns to sign-in. Account includes plan and usage, sign-out and confirmation before deleting the account and hosted data. [Mobile client](../mobile/App.tsx) · [API adapter](../mobile/src/api.ts) · [Account deletion](../backend/src/routes/me.js)
- Prepare creates a Mock, Live or Coding attempt with a role and optional objective. Live requires a company. An account playbook and answer-depth preference can be saved and captured in each attempt. Mock requests questions and follow-ups through `/api/interview`. Live and Coding use Answer Assist through `/api/hint` for a typed or transcribed question. End syncs the bounded transcript, and History lists hosted attempts from the same account. [Session setup](../mobile/src/domain/session.ts) · [Interview screen](../mobile/src/components/InterviewSession.tsx) · [Hosted sessions](../backend/src/routes/sessions.js)
- Paste text or pick a PDF, DOCX, TXT or Markdown file. The authenticated `/documents/upload` route extracts text server-side, up to a 5 MiB file and 300,000 extracted characters. The attempt uses explicitly selected hosted documents. If retrieval for that selection fails, the screen surfaces the error before generation. Device file picking, multipart transfer and extraction need end-to-end acceptance. [Document picker](../mobile/src/components/DocumentSetup.tsx) · [Upload route](../backend/src/routes/uploads.js) · [Document context](../backend/src/routes/documents.js)
- Record requests microphone permission only after the user taps Record. A stopped clip is copied file-to-file into the account-scoped app-private documents directory before any network request; it is not uploaded until the user taps **Transcribe · upload audio**. The upload is authenticated `/transcribe` and the current hosted provider is Deepgram; the transcript fills an editable answer or question. Typing remains available when permission or transcription fails, and a failed upload leaves the local clip available for retry. Audio is bounded to 120 seconds / 5 MiB per clip, 20 clips / 100 MiB per account, with expired-clip cleanup on library open or a new save; the oldest clip is removed when a storage cap is reached. The library can play, transcribe, or delete clips individually or all at once. Sign-out retains files for that account on that device; account deletion requests removal from MockMate local storage too. Files use the OS app sandbox, with no additional file-level encryption by MockMate; device backups may include app data depending on OS settings, and MockMate does not synchronize clips to hosted account history. Hosted transcription probes duration and reserves STT quota before contacting the provider; provider retention terms still require review before public store claims. [Recording flow](../mobile/src/components/InterviewSession.tsx) · [Local store](../mobile/src/domain/localRecordings.ts) · [Library](../mobile/src/components/LocalRecordingLibrary.tsx) · [Transcription route](../backend/src/routes/transcribe.js)
- Duo shares a code-based invitation or hands off to the desktop-created room in a WebRTC-capable browser. Native pairing and remote controls remain roadmap work. [Duo screen](../mobile/App.tsx) · [Mobile and Duo roadmap](ROADMAP.md#mobile-and-duo)

## Run source checks

From the repository root with Node 24, install the mobile lockfile, audit all mobile dependencies, and run TypeScript and domain tests. Expo exports provide an additional bundle check for each platform. The mobile lockfile uses standard npm peer-dependency validation; keep SDK 58, React, React Native, and Expo modules aligned with the SDK's bundled native-module map, then re-run both native exports after dependency changes.

```bash
npm --prefix mobile ci
npm --prefix mobile audit --audit-level=low
npm run mobile:verify
cd mobile
EXPO_OFFLINE=1 npx expo export --platform ios --output-dir dist-ios
EXPO_OFFLINE=1 npx expo export --platform android --output-dir dist-android
```

The mobile workflow runs verification on mobile or workflow PR changes, fails on any mobile dependency advisory, exports offline JavaScript bundles for iOS and Android, and also runs root tests, API smoke and the renderer build. Exports and PR checks provide source evidence. Record the EAS build ID and physical test results separately. [Mobile workflow](../.github/workflows/mobile-beta.yml)

On December 2, 2026, source revision `f7f9b30` passed TypeScript, all eight mobile domain tests and offline Expo exports for iOS and Android on Node 24.22.3.

A pre-refresh mobile source validation recorded on December 17, 2026 passed TypeScript, 16/16 domain tests, mobile `npm audit` with zero findings, Expo config validation, and offline iOS/Android exports on Node 24.21.0 using npm 10.9.8 and npm 11.21.3. That record predates the dependency refresh below.

The December 17, 2026 dependency refresh was validated in this sandbox with Node 24.21.0 and npm 11.21.3. After a clean `npm ci --ignore-scripts`, mobile TypeScript and all 16 domain tests passed, `npm audit --audit-level=low` reported zero findings, and offline iOS/Android JavaScript exports succeeded. `EXPO_OFFLINE=1 npx expo install --check` reports the SDK-aligned dependencies as up to date but warns that offline validation is unreliable. Install scripts were skipped because the sandbox could not reach GitHub's release-asset host; these source/bundle checks do not establish microphone, playback, persistence, interruption, account-switch, backup or deletion behavior on a physical device.

For an interactive source run, set `EXPO_PUBLIC_API_BASE` and run `npm run mobile:start` from the root. `npm run mobile:ios` and `npm run mobile:android` open the corresponding emulator or simulator when installed. [Source commands](../package.json)

## Configure the hosted beta

1. Set `EXPO_PUBLIC_API_BASE` to the full hosted backend's public HTTPS base URL, without an `/api` suffix, embedded credentials or a fragment. The app calls `/auth`, `/sessions`, `/documents`, `/transcribe` and `/api/*` from that base. The build workflow requires `/health` to return HTTP success with `ok: true`. [API adapter](../mobile/src/api.ts) · [Build environment validation](../mobile/scripts/validate-build-env.mjs)
2. Use `MOCKMATE_HOSTED=1`, a stable `JWT_SECRET` of at least 32 characters, `MONGO_URI`, explicit `CORS_ORIGIN` entries, a server-side LLM provider key and `DEEPGRAM_API_KEY`. The full backend mounts session, document and upload routes after connecting to MongoDB. Keep all provider credentials on the server. [Hosted config](../backend/src/hostedConfig.js) · [Backend mounts](../backend/server.js)
3. When `REQUIRE_EMAIL_VERIFICATION` is enabled, deploy a valid `VERIFY_URL_BASE` and email delivery using `RESEND_API_KEY`. Signup then returns a verification request without a token. The mobile API handles that response, and the sign-up screen still needs an explicit check-your-email state. Exercise the verification and sign-in round trip before inviting testers. [Hosted signup](../backend/src/routes/auth.js) · [Mobile signup screen](../mobile/App.tsx)

## Distribute a private build

Use the manual **Mobile beta builds** workflow after the owner links an EAS project in `mobile/app.json`, configures signing credentials and sets `EXPO_TOKEN` and `EXPO_PUBLIC_API_BASE` in the `mobile-beta` GitHub environment. The reviewed app config has no `extra.eas.projectId`, so this configuration gate is still open. [Expo app configuration](../mobile/app.json) · [Mobile workflow](../.github/workflows/mobile-beta.yml)

| Target | Workflow build | Distribution |
| --- | --- | --- |
| Android | `preview` | Signed internal APK for authorized testers. |
| iOS | `production` | Signed iOS build. Optional `submit_testflight` requires iOS and configured Apple and App Store Connect credentials. |

As of December 2, 2026, the latest publicly listed mobile workflow run was an October 4 PR run. Verification passed and the build job was skipped. Public workflow history showed zero manually dispatched runs. Signed build and device installation evidence remain open for the reviewed source. [PR verification run](https://github.com/vsv2014/MockMate/actions/runs/37173761091) · [Mobile workflow history](https://github.com/vsv2014/MockMate/actions/workflows/mobile-beta.yml)

## Physical acceptance before store distribution

- Record the exact commit, app build ID, backend environment, OS and device model. Run on one iPhone and two materially different Android devices. Use synthetic practice accounts, audio and documents. [Mobile and Duo roadmap](ROADMAP.md#mobile-and-duo)
- Check login, verification where enabled, token expiry, sign-out, plan limits and confirmed account deletion. Use a disposable account for deletion. Check that its hosted sessions and documents are gone and that another account retains its own data. Verify billing entitlements in the intended hosted configuration. [Account flows](../mobile/src/api.ts) · [Hosted account deletion](../backend/src/routes/me.js)
- On each physical target, verify microphone permission denial, the visible active indicator and stop control, the 120-second bound, system interruption and background-stop behavior. Confirm Stop first saves a playable local clip and makes no network request; only **Transcribe · upload audio** sends it to authenticated `/transcribe`. Test offline capture, failed upload and retry, app relaunch recovery, account A/B isolation, sign-out retention, 30-day expiry cleanup, count/byte-cap eviction, per-clip/delete-all actions, and local cleanup after account deletion. Then check editable transcription, typed fallback, End and History after relaunch. These device and provider-retention checks remain externally pending; source tests do not prove them. [Interview screen](../mobile/src/components/InterviewSession.tsx) · [Local library](../mobile/src/components/LocalRecordingLibrary.tsx) · [Local-store tests](../mobile/src/domain/localRecordings.test.ts)
- Pick and extract PDF and DOCX files through the hosted service. Include empty or image-only PDFs, oversized files and a deleted selected source. Confirm diagnostics and store privacy disclosures match actual hosted text/audio transfers and retention. [Upload route](../backend/src/routes/uploads.js) · [Release evidence](evidence/VALIDATION_STATUS.md)
