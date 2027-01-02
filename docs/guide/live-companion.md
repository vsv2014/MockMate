# Live companion

The Live companion transcribes a permitted interview session and surfaces answer guidance in real time. It is designed for sessions where assistance and capture are allowed — check the rules of your session first.

> [!WARNING]
> Use authorized capture only, and comply with meeting and assessment rules. Never assume recording or assistance is permitted. MockMate does not send a recording notification to participants — tell everyone and obtain their agreement before recording.

## Before you go live: Ready Room

Ready Room is the pre-flight check:

1. Confirm your **microphone** (or system-audio source) is selected and levels are healthy.
2. Review **capture permissions** for your platform.
3. Choose a model in **Live setup → More options** — pin one, or leave **Automatic**. Set **Full answer depth** deliberately; maximum depth is slower by design.
4. Confirm everyone in the session knows capture is happening.

## During the session

- Transcription runs from your selected audio source; Live answers stream from the provider route Automatic picks (or your pinned model).
- Screen capture depends on platform and share mode — verify the share preview shows what you expect before relying on it.
- Long sessions on free-tier keys trigger the **budget saver** (fast tier, concise answers) instead of failing at a quota wall. See [AI keys & models](ai-keys.md).

## Recording: what is and isn't shipped

Local session recording is a **source-only, Windows-first** feature. It is **not** included in the published v1.7.0 installer, and its capture, codec, packaging, and licensing gates are still open.

When it ships, the design keeps media on your device with no cloud-upload path: app-managed media, manifests, and retention preferences are encrypted at rest with per-account keys wrapped by OS secure storage. New recordings persist only the local user's assertion — not verified participant-consent proof — and offer 7-, 30- (default), or 90-day retention, or keep-until-deleted.

> [!IMPORTANT]
> Account deletion removes app-managed media and its wrapped key, but not external MP4 exports or OS backups. The app cannot verify participant consent.

Current scope and gates: [Local session recording](../LOCAL_SESSION_RECORDING.md) · [Recording roadmap](../RECORDING_ROADMAP.md).

## Verification status

Live behaviour is verified per exact build, not by CI alone. See the [validation record](../evidence/VALIDATION_STATUS.md) and the [screen-share verification matrix](../STEALTH_BROWSER_MATRIX.md) before making availability claims.
