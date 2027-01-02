# Security & privacy

MockMate is local-first, and its trust story is deliberately narrow: this page states what is enforced, what is disclosed, and what is **not** claimed.

> [!IMPORTANT]
> Use authorized capture only, and comply with meeting and assessment rules. Never assume recording or assistance is permitted.

## Keys and local data

- MockMate never ships provider keys in the app, installer, or repository.
- Desktop BYOK keys are encrypted at rest with OS secure storage and sent only to the provider that issued them. See [AI keys & models](ai-keys.md) for where keys belong.
- Managed (hosted) keys live server-side only; end users never see them.
- Google OAuth server routes use short-lived, hashed, single-use exchange codes. The UI launch and Electron deep-link handoff are not wired, so Google sign-in is not advertised as an end-to-end available flow; email/password remains the supported client sign-in path.
- Keep populated `.env` files untracked and out of release artifacts. Rotation procedure: [Secret rotation](../SECRET_ROTATION.md).

## Capture and recording boundaries

- Live capture requires your platform permissions; verify the share preview on your platform and share mode.
- Source-only local recording keeps media on-device with no media-upload path; app-managed media, manifests, and retention preferences are encrypted at rest with per-account OS-wrapped keys.
- MockMate does not send a recording notification to participants or the meeting service. Tell everyone and obtain their agreement before recording — the app cannot verify participant consent.
- AI and transcription requests can still transmit selected inputs to configured providers.

## Your data: export and deletion

- **Export.** In the app: **Account → Export my data (JSON)**. It returns your hosted profile, practice sessions with transcripts, documents, live-companion snapshots, ledger rows and metered usage, merged with the stores this device holds (history, saved jobs, Interview Kits, drafts, checkpoints). Responses are never cached and every section is scoped to your account. If a section could not be paged to the end, the file says so (`complete: false`) rather than looking finished. Save the file somewhere you control: it is plaintext and contains your answers and résumé text. Export requests carry their own rate limit (30/minute) because they are the heaviest read path under `/me` and no other limiter covers them; a leaked token cannot drain an account page after page at an unmonitored rate.
- **What export does not include.** Your provider (BYOK) keys and local recording media. Keys are billing-bearing credentials kept in OS-backed secure storage; media export remains an explicit user-chosen path. Exporting from one device also cannot include another device's local rows until server-side sync lands.
- **Deletion.** Deleting your account removes hosted account, usage, session, document, live-companion and growth/referral rows. Desktop requires its scoped local cleanup to succeed before requesting hosted deletion. Mobile attempts to clear the deleted account’s scoped recordings and offline session-sync JSON after hosted deletion succeeds, and reports any incomplete local cleanup; sign-out alone retains that offline data. Financial ledger rows (payments, commissions, refunds, credit purchases) are retained pseudonymised for reconciliation until a retention policy is published.
- **Retention today.** Ephemeral things expire: live-companion rows and managed speech tickets through database TTLs, local drafts and checkpoints on read, local recordings on the 7/30/90-day or keep-until-deleted rule you chose. **Your own practice content does not expire** — hosted sessions, documents and résumé text are kept until you delete them. No retention period has been published, so none is enforced.

## Responsible use

- Interview material, screenshots, and customer data do not belong in the repository.
- Report vulnerabilities privately per the [security policy](../../SECURITY.md) rather than opening a public issue.

## Learn more

| Topic | Source |
| --- | --- |
| Trust posture summary | [Trust & security page](/trust.html) |
| Vulnerability reporting | [Security policy](../../SECURITY.md) |
| Recording scope & gates | [Local session recording](../LOCAL_SESSION_RECORDING.md) |
| Export and deletion behaviour | [Architecture §5 and §11](../ARCHITECTURE.md) · [open retention work](../ROADMAP.md) |
| Commercial boundary | [Public core / commercial boundary](../PUBLIC_CORE_COMMERCIAL_BOUNDARY.md) |
| Architecture & storage | [Architecture](../ARCHITECTURE.md) |
