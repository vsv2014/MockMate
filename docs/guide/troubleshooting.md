# Troubleshooting & diagnostics

Start with the symptom table. If you need evidence for a bug report, export redacted diagnostics from **Settings → Export logs** and attach them to the issue.

## Common symptoms

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Windows blocks the installer | Unsigned preview triggers SmartScreen | Verify the SHA-256 checksum, then decide whether to trust the source. See [Get MockMate](getting-started.md). |
| No answers at all | No working provider key, or a failed key test | Add a key in **Settings → API keys** and run its connection test. See [AI keys & models](ai-keys.md). |
| Answers suddenly get shorter/faster | Budget saver engaged after ~15 answers or ~60k tokens | Expected on free tiers. Watch the notice next to the token gauge. |
| Answers feel slow | Every added key joins failover; maximum depth is slow by design | Pin a provider in Live setup, lower the depth, or remove keys you do not want tried. |
| Microphone not heard | Wrong source or missing permission | Re-run Ready Room checks before going live. |
| Screen capture missing/wrong | Platform or share-mode limits | Verify the share preview; behaviour depends on platform and share mode. |
| Imported docs ignored | Material not selected for the active Kit | Select the material for the Kit. See [Documents & connected sources](connected-sources.md). |

## Export diagnostics

1. Open **Settings → Export logs**.
2. Use the redacted export for debugging and issue evidence.
3. Do not attach raw `.env` files, provider keys, raw interviews, or unredacted screenshots.

Developer diagnostics, session metrics, and evaluation harness details: [Diagnostics](../DIAGNOSTICS.md) · [Session metrics](../SESSION_METRICS.md) · [Evals](../EVALS.md).

## Still stuck?

Search existing issues, then file a new one with: your platform and build (preview vs source), the symptom, the steps you took, and the redacted log export.

- [Report an issue](https://github.com/vsv2014/MockMate/issues)
- [Validation record](../evidence/VALIDATION_STATUS.md) — what was actually verified on each build
- [FAQ](faq.md)
