<p align="center">
  <img src="public/icon.svg" alt="MockMate" width="64" height="64">
</p>

# Security policy

## Supported code

Security fixes target the current default branch and the newest supported release.
Older previews and unsigned personal builds may require upgrading before a fix can be
applied. Release notes identify any version-specific mitigation.

Use the release guide to identify the distribution channel and the validation record to check signing and device acceptance for the exact artifact. [Release process](docs/RELEASE.md) · [Validation status](docs/evidence/VALIDATION_STATUS.md)

## Reporting a vulnerability

Use the repository's private vulnerability reporting flow on GitHub. Do not open a public
issue for an unpatched vulnerability and do not include real API keys, access tokens,
interview content, resumes, audio, screenshots, or other personal data in a report. [Report a vulnerability](https://github.com/vsv2014/MockMate/security/advisories/new)

Include:

- affected version or commit;
- platform and packaging type;
- a minimal reproduction using synthetic data;
- expected and observed behavior;
- impact and any known workaround.

Reports are validated against the current source and applicable packaged build. A source
fix is not considered released until the required packaging, signing, update, smoke, and
rollback evidence is complete.

[Security boundaries](docs/ARCHITECTURE.md#11-security-boundaries) · [Secret rotation](docs/SECRET_ROTATION.md)
