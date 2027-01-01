# Documents & connected sources

MockMate grounds preparation in material **you select** — local documents you import, plus reviewed material from supported desktop connectors. Selection is the control surface: only selected material is used for retrieval.

## Local documents

Import selected local files (résumés, job descriptions, notes, PDFs) into a Kit. What you select for a Kit is what Solo questions and feedback can draw on — keep it current, and remove material that no longer applies.

## Connected accounts

Supported desktop connectors bring reviewed material (for example, Google Drive documents) into the same selection flow. The current connector path covers Google Docs and plain-text files, and requires a one-time backend configuration plus a dedicated test account before it is production-ready.

> [!NOTE]
> Packaged OAuth and OS-keyring acceptance are tracked separately from the source implementation. Treat connector availability as configuration-dependent until the validation record says otherwise for your build.

Setup and architecture: [Connected accounts & OAuth](../TRACK_B_CONNECTED_ACCOUNTS_OAUTH.md) · [Composio setup](../COMPOSIO_SETUP.md).

## Privacy notes

- Import only material you are authorized to use.
- Keep raw interviews, credentials, screenshots, and customer data out of the repository and out of shared Kits.
- AI and transcription requests can transmit selected inputs to the providers you configured. See [Security & privacy](security-and-privacy.md).

## Troubleshooting

If imported material never influences answers, check in order: the file is actually selected for the active Kit, the connector completed its review step, and your provider key can serve the session. The [troubleshooting guide](troubleshooting.md) covers log export for deeper checks.
