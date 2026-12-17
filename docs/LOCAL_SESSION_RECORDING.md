# Local session recording (P0)

This page describes the current implementation and privacy boundary. The phased product, QA, privacy, release and scale plan is in the [recording roadmap](RECORDING_ROADMAP.md).

## Scope and privacy boundary

P0 is Windows-first and remains source-only; it is not in the published v1.7.0 installer. Before starting, the MockMate user must tell everyone on the call, obtain their agreement, and confirm the interview rules and applicable law permit recording. The checkbox is the local user's attestation; MockMate cannot verify other participants' consent. **MockMate does not send a recording notification to participants or the meeting service.** Its REC state is shown in the recorder's MockMate UI (including the collapsed overlay); platform and OS indicators can vary. Never assume capture is undetectable, and do not use the feature for covert recording.

The user selects a screen/window and 720p/30 (default) or 1080p/30, and may opt in to webcam picture-in-picture. Windows display loopback audio and the microphone are captured into separate left/right audio channels. No recording bytes are written to transcript/session SQLite or uploaded by the recorder.

Source media is kept under Electron `userData/recordings`, partitioned by an account-scope hash and recording UUID. That hash separates the app namespace; it is not encryption. The recorder has no media upload path or AWS/S3/cloud sync. It writes ordered WebM chunks and a local manifest for interruption recovery and disk-space checks. History exposes playback, local MP4 export, and deletion of the app-managed source separately from transcript deletion.

The manifest persists a run ID, timestamps/status/recovery state, capture source ID/type/name, resolution/frame rate, audio-option flags, container, byte/chunk counts and failure code. The consent checkbox gates capture, but the attestation is not persisted; there is no participant list or verifiable consent receipt. The source media and manifest are **not encrypted at rest by MockMate**. Protect the OS account/device and review backup settings. MP4 exports are saved to a location the user chooses and are not removed when the original app-managed recording is deleted.

**Storage recommendation:** keep the v1 recorder local-first; do not upload interview media to AWS or another cloud implicitly. There is no cloud vendor decision or integration in this repository. If explicit backup/sync becomes a product requirement, consider private object storage (S3 is one option, not a decision) rather than media blobs in MongoDB, and require a separate opt-in, strong encryption/key management, tenant authorization, short-lived transfers, retention/deletion controls, access auditing and a reviewed data-residency/provider policy.

A failed stop/finalization retains the active recording ID and committed chunks so the user can retry saving; Live session end remains blocked until retry succeeds. An orderly app shutdown marks an active recording interrupted, and crash recovery retains only fully committed chunks.

P0 does not include macOS/Linux full-session or system-audio capture, nor transcript-to-video seeking. Do not describe those platforms as having full-session recording until their native capture paths are implemented and tested.

## Packaging and codec gate

`ffmpeg-static@5.3.0` is currently a provisional dependency. Its npm package declares `GPL-3.0-or-later`; the exporter requests `libx264` H.264 video and AAC audio. The `asarUnpack` rule is present, but the executable is **not present in this checkout** because dependency installation skipped lifecycle scripts. Therefore MP4 export capability correctly remains unavailable in this environment.

Public release workflows are blocked by default while the Windows acceptance and FFmpeg licensing gates are unresolved. After the clean Windows capture/package acceptance is recorded and release counsel records an approval with compliance evidence, an authorized maintainer must set `MOCKMATE_LOCAL_RECORDING_WINDOWS_ACCEPTED=true`, `MOCKMATE_LOCAL_RECORDING_VALIDATION_REFERENCE=<acceptance-record>`, `MOCKMATE_FFMPEG_DISTRIBUTION_APPROVED=true`, and `MOCKMATE_FFMPEG_LICENSE_REVIEW_REFERENCE=<review-record>` as GitHub repository variables. The workflow gate checks for all four values; it does not replace physical testing or legal review. Do not set these variables before the exact binary/build configuration, participant-consent flow, and distribution obligations have been reviewed.

Before redistributing a Windows build, release engineering must:

1. Install from the exact lockfile with lifecycle scripts enabled in a trusted Windows x64 build environment, confirm the binary and its license sidecar are present under the packaged app's `app.asar.unpacked` tree, run the packaged encoder verifier, and record the binary's version and digest.
2. On a clean Windows x64 machine, verify the local user cannot start without affirming that every participant has agreed, and verify the UI plainly says MockMate does not notify participants. Separately tell participants and obtain their agreement before testing. Confirm the selected screen/window is the one captured, 720p/30 and 1080p/30 work, webcam remains opt-in, and both loopback and microphone audio are present in their intended channels. Exercise stop/retry, interrupted recovery, playback, deletion, and transcript/media separation.
3. Run the packaged binary with `-version`, inspect its enabled encoders/codecs for `libx264` and AAC, and perform a real WebM-to-MP4 transcode followed by playback in Windows Media Player and a browser.
4. Verify the NSIS installer contains and executes the unpacked binary after install/update; ensure code signing, SmartScreen, antivirus, and uninstall behavior are acceptable.
5. Review the exact FFmpeg build configuration, codec and dependency notices, GPL obligations, and source/offer requirements with release counsel. Include required license notices and source-compliance materials before distribution. The repository's MIT license does not change third-party terms.

A Linux build, unit tests using a fake FFmpeg process, or package metadata alone do not satisfy the Windows, codec, or licensing gates above. The current development environment uses Node 22 while this repository requires Node 24, which is another reason not to treat local packaging as release validation.
