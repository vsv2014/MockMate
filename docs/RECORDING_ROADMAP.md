# MockMate recording roadmap

**Updated:** December 17, 2026

**Planning assumption:** the current testing cohort is the owner plus QA, with fewer than 20 testers expected; production audience and recording volume are not yet known. This roadmap uses release gates rather than calendar promises. A small QA cohort is not a production capacity target.

See [current implementation and privacy boundary](LOCAL_SESSION_RECORDING.md), the [general product roadmap](ROADMAP.md), the [release checklist](RELEASE_CHECKLIST.md), and [validation status](evidence/VALIDATION_STATUS.md).

## Product direction

- **Local-first during testing.** Recording is captured on the user's Windows device and stays in the app's local data directory. There is no recorder upload or AWS/S3 integration. This keeps interview media out of MockMate's network path; it does not provide backup or cross-device access.
- **Plan for growth without pre-building a large operations stack.** Keep media out of MongoDB and out of the Express request path. Add cloud backup only if product requirements justify it; make it an explicit, separately consented feature.
- **Be honest about consent and privacy.** MockMate does not notify call participants, cannot verify their agreement, and does not persist the current consent checkbox as a receipt. Recording media and manifests are not encrypted at rest by MockMate. These are current limits, not implied guarantees.
- **Ship only from evidence for the exact artifact.** Passing CI is useful, but is not physical Windows capture acceptance, legal review, or approval to publish.

## Current baseline

The desktop recorder is **source-only on open PR #188** and is absent from the published v1.7.0 installer. The implementation on this branch currently provides:

| Area | Current behavior |
|---|---|
| Capture | Windows-first screen/window selection; 720p/30 or 1080p/30; optional webcam picture-in-picture. |
| Audio | Windows loopback/system audio and microphone are put in the left/right channels of one stereo recording track; they are not separate editable audio files. |
| Storage and recovery | Ordered WebM chunks and a manifest under Electron `userData/recordings`, account-scope namespacing, free-space checks, interrupted-session recovery, and retryable finalization. The scope hash is namespace separation, not encryption. |
| History actions | Playback, per-recording deletion of the app-managed source, and optional MP4 export when the packaged FFmpeg build is available. An exported MP4 is user-saved and is not removed when the source is deleted. |
| Consent and notice | A local-user start gate and an in-app REC indicator. The app does not send participant notifications or retain a consent receipt. |
| Cloud and platforms | No upload, sync, backup, or object-store provider. Full-session capture is not enabled on macOS/Linux. |

At PR head `2a0b531`, the visible Desktop CI Linux/Windows checks, general verify, mobile PR verification, and Vercel checks passed. The Windows CI job built and smoke-tested a packaged validation artifact and verified its bundled FFmpeg; **it did not establish physical capture acceptance or legal distribution approval**. The Mobile beta build job is skipped for pull requests by design. [Exact validation records](evidence/VALIDATION_STATUS.md).

## Milestones

### M0 — Owner and QA validation (now; test-only)

**Goal:** verify the real capture workflow on clean Windows hardware using only consented test sessions. Keep the feature source-only during this phase.

- [ ] Reconcile PR #188's title and description with its current scope and head. The existing description still names an earlier head and test totals; do not carry those forward as evidence for this commit.
- [ ] Record the exact PR commit, installer/artifact SHA-256, Windows version/build, device, FFmpeg version/build configuration/digest, and test outcome. Do not include participant names or recording contents in the evidence record.
- [ ] On clean Windows x64, check source selection and that the selected screen/window—not another source—is captured. Exercise both resolutions, 30 FPS behavior, webcam-off default and opt-in camera.
- [ ] Verify loopback and microphone audio are present in the intended left/right channels and stay understandable through playback and MP4 export. Record real file sizes and duration; encoder target bitrates are not guaranteed output sizes.
- [ ] Exercise ordinary stop, Live-session end, source/display disappearance, microphone loss, app shutdown, renderer reload/crash, disk pressure, stop/finalization retry, and recovery. Confirm no uncommitted partial chunk is presented as committed media.
- [ ] Test playback, per-recording source deletion, account switching, sign-out, account removal, reinstall/upgrade, and the behavior of user-exported MP4 copies. Verify no recording media is sent over the network by the recorder.
- [ ] Use the checklist in [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md); update validation evidence only for the exact tested artifact.

**Exit gate:** QA evidence is reproducible and archived; there are no unresolved data-loss, account-isolation, misleading-consent, or capture-source issues. CI success alone does not pass this gate.

### M1 — Privacy and local data lifecycle (before a broad public release)

**Goal:** turn the current disclosure of known limitations into an explicit product/security decision and tested behavior.

- [ ] **Choose an at-rest protection policy.** Prefer application-level encryption for source media and manifests, with a documented key-wrapping, recovery, upgrade, backup, and deletion design. If the product instead accepts unencrypted local files, document the threat model and residual risk and keep the disclosure prominent; never imply that the account-scope hash or file permissions are encryption.
- [ ] **Define retention and storage management.** Add a visible total-storage view and a user-controlled cleanup path (including delete-all); decide whether a retention setting or storage quota is required. Keep the existing free-space guard and test behavior near the reserve threshold.
- [ ] **Close account/data deletion behavior.** Verify what account removal and app-data cleanup do to recordings. Add an explicit, tested recording cleanup path if those flows are expected to remove local media. Treat MP4s saved outside `userData` separately and do not claim MockMate can delete copies it does not manage.
- [ ] **Set the consent policy.** Keep a clear pre-start notice and require the local user to affirm that participants were informed and agreed. Decide with appropriate legal/privacy review whether a local attestation receipt is useful. If stored, it records only the user's assertion and notice version/time; it cannot prove other participants consented. Avoid collecting participant identities unless a reviewed requirement needs them.
- [ ] Decide whether a copyable participant-notice template would help users. Do not promise an automatic Zoom/Meet/Teams notification or infer permission from a platform indicator.
- [ ] Test privacy-safe diagnostics and support guidance: never log media bytes, transcripts, participant details, source titles, or local file paths.

**Exit gate:** the product owner and security/privacy reviewer have recorded the encryption, retention, deletion, consent, and support policies; UI, implementation, and release checklist agree with those decisions.

### M2 — Windows release candidate (blocked until M0 and M1)

**Goal:** validate and distribute one exact Windows artifact only after the privacy and dependency gates are resolved.

- [ ] Install from the exact lockfile with lifecycle scripts enabled in a trusted Windows x64 environment. Verify the packaged `ffmpeg.exe`, license sidecar, version, codecs, build configuration, and binary digest.
- [ ] Complete a real WebM-to-MP4 transcode and playback in Windows Media Player and a browser; exercise installer install/update/uninstall behavior and confirm the user-data/recording retention behavior matches the UI.
- [ ] Complete FFmpeg license/source-compliance review for the exact bundled binary and its codecs. The repository's MIT license does not override `ffmpeg-static`'s declared GPL-3.0-or-later terms.
- [ ] Record Windows acceptance and license-review evidence. Only an authorized maintainer may then set the four repository variables enforced by public release workflows: `MOCKMATE_LOCAL_RECORDING_WINDOWS_ACCEPTED`, `MOCKMATE_LOCAL_RECORDING_VALIDATION_REFERENCE`, `MOCKMATE_FFMPEG_DISTRIBUTION_APPROVED`, and `MOCKMATE_FFMPEG_LICENSE_REVIEW_REFERENCE`.
- [ ] Update public release metadata and notices only for the artifact actually published. Keep v1.7.0 metadata unchanged; it does not contain this recorder.

**Exit gate:** exact Windows artifact passes physical acceptance, privacy decisions are implemented and disclosed, and FFmpeg distribution approval/evidence is complete. A CI artifact is not a public release.

### M3 — Optional cloud backup and growth (conditional; not needed for QA)

**Decision gate:** first confirm a user need for cross-device access, backup, or managed retention. If local-only storage meets the product need, keep it; adding a cloud service creates additional privacy, security, cost, support, and deletion obligations.

If cloud backup is approved:

- [ ] Define storage-provider operations and lifecycle contracts before adding a provider. The controller currently receives a store dependency, but playback/export are based on local file paths; remote upload/download/sync behavior does not exist.
- [ ] Use a private object store (S3 is a candidate, not a selected vendor) for media and keep only authorization-scoped metadata/object keys in MongoDB. Upload media directly to storage using short-lived, account-scoped authorization; do not proxy large recordings through Express or store media blobs in MongoDB.
- [ ] Require explicit opt-in, TLS, private bucket policies, tenant authorization, short-lived access, integrity verification, encryption/key management, upload cancellation/retry, incomplete-multipart cleanup, retention/deletion, export, access audit, regional/data-residency review, per-account quotas, and cost alerts.
- [ ] Decide whether server-side encryption meets the privacy goal or whether client-side encryption is needed. Client-side encryption reduces provider visibility but changes recovery, sharing, playback, and transcoding requirements.
- [ ] Test account deletion, retention expiry, failed/partial uploads, revoked access, multi-device use, and recovery from a lost device before enabling sync broadly.
- [ ] Size from measured workloads: `active users × recording hours per user × measured storage per hour × retention period`, plus backups/overhead. The configured 3 Mbps/720p and 5 Mbps/1080p video targets plus 192 kbps audio imply roughly 1.44 GB/hour and 2.34 GB/hour respectively by bitrate arithmetic; these are planning estimates, not guaranteed file sizes. Use QA measurements before setting quotas or forecasting cost.
- [ ] Keep the API stateless where practical, add service/storage metrics and privacy-safe alerts, and scale from measured upload/concurrency/retention needs. The existing Railway/Vercel files describe repository configuration, not proof of a live deployment. Do not introduce Kubernetes, groundcover, or PM2 without a separate operational need.

**Exit gate:** cloud storage is opt-in by product policy, its authorization and deletion lifecycle pass tests, costs/retention are measurable, and public privacy disclosures match the implementation.

### M4 — Capture and review enhancements (after reliability and demand)

Prioritize based on QA and user feedback rather than adding all features pre-launch:

- [ ] Pause/resume with clear time and audio-gap behavior.
- [ ] Bookmarks/notes and transcript-linked playback seeking, with explicit boundaries for transcript persistence and provider transfer.
- [ ] Trim/export controls, direct WebM export, and user-visible management of exported copies.
- [ ] Separate editable audio tracks/stems if users need them; today the two sources are channels in one stereo track.
- [ ] macOS/Linux capture only after native capture, system audio, permissions, packaging, and physical-device tests exist for each platform.
- [ ] Organization/team policies, admin retention, and shared libraries only after the product has an authenticated multi-user requirement and a reviewed authorization model.

## Release decisions to close

1. Is broad-release recording local-only, or does it offer opt-in cloud backup?
2. Is application-level encryption required for local source media and manifest?
3. What are the retention, delete-all, account-removal, and exported-copy expectations?
4. Is a local user attestation sufficient, or is another consent workflow required? What must never be claimed as proof?
5. Who signs off the exact FFmpeg binary, codecs, and redistribution materials?

Until these questions and the gates above are closed, describe recording as **source-only, Windows-first, local storage without MockMate at-rest encryption**, not a generally released or cloud-backed feature.
