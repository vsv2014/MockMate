# MockMate v1.6.6 Release Notes

MockMate v1.6.6 was published as an unsigned Windows x64 NSIS Personal Preview for BYOK/local use, with a checksum and release notice. It used a separate app identity and required manual updates. The Git tag points to `4f80d22`, which contains the explicit unsigned publication request. [Published v1.6.6 pre-release](https://github.com/vsv2014/MockMate/releases/tag/v1.6.6)

This historical preview addressed Live usability problems reported in v1.6.5.

- Live answer typography doubles: main answer 27px, full answer 26px, code 24px; question and control text also doubles.
- Default overlay is 600×720, clamped to the current display. Expanded Windows windows are resizable; the collapsed badge stays fixed at 72×72. Opening geometry is applied with the mode transition, and resize gestures start from native dimensions.
- Microphone auto-answering resumes after the existing speaker heuristic locks and audio is not degraded. Candidate/unknown speakers remain gated; speaker ID 0 is treated as valid.
- Manual answers and retries disable automatic skipping. Skipped responses now show a failure and retry action.
- Session notes retain Back/minimize/close/resize controls. Report generation can be left, abandoned requests are aborted, and evaluation times out after 30 seconds.

## Validation and limitations

The original candidate review recorded a passing production build and 845 passing tests. Physical Windows checks for first-open resize, collapse and drag transparency, display scaling, and microphone behavior were still open. Speaker lock used a heuristic, and the review recorded separate Claude 400 errors and answer-quality issues as unresolved. See the [validation status](evidence/VALIDATION_STATUS.md) for evidence on later builds.

The tagged desktop package and lock files used version 1.6.6. Backend and mobile manifests followed their own versions.

[Changelog](../CHANGELOG.md) · [Release process](RELEASE.md) · [Acceptance checklist](RELEASE_CHECKLIST.md)
