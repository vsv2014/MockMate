# Security & privacy

MockMate is local-first, and its trust story is deliberately narrow: this page states what is enforced, what is disclosed, and what is **not** claimed.

> [!IMPORTANT]
> Use authorized capture only, and comply with meeting and assessment rules. Never assume recording or assistance is permitted.

## Keys and local data

- MockMate never ships provider keys in the app, installer, or repository.
- Desktop BYOK keys are encrypted at rest with OS secure storage and sent only to the provider that issued them. See [AI keys & models](ai-keys.md) for where keys belong.
- Managed (hosted) keys live server-side only; end users never see them.
- Keep populated `.env` files untracked and out of release artifacts. Rotation procedure: [Secret rotation](../SECRET_ROTATION.md).

## Capture and recording boundaries

- Live capture requires your platform permissions; verify the share preview on your platform and share mode.
- Source-only local recording keeps media on-device with no media-upload path; app-managed media, manifests, and retention preferences are encrypted at rest with per-account OS-wrapped keys.
- MockMate does not send a recording notification to participants or the meeting service. Tell everyone and obtain their agreement before recording — the app cannot verify participant consent.
- AI and transcription requests can still transmit selected inputs to configured providers.

## Responsible use

- Interview material, screenshots, and customer data do not belong in the repository.
- Report vulnerabilities privately per the [security policy](../../SECURITY.md) rather than opening a public issue.

## Learn more

| Topic | Source |
| --- | --- |
| Trust posture summary | [Trust & security page](/trust.html) |
| Vulnerability reporting | [Security policy](../../SECURITY.md) |
| Recording scope & gates | [Local session recording](../LOCAL_SESSION_RECORDING.md) |
| Commercial boundary | [Public core / commercial boundary](../PUBLIC_CORE_COMMERCIAL_BOUNDARY.md) |
| Architecture & storage | [Architecture](../ARCHITECTURE.md) |
