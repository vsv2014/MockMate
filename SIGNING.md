# Code Signing (Windows + macOS)

The signed Windows release workflow requires trusted Authenticode signing and a matching certificate publisher. It verifies the installer and app signatures before publishing. The macOS instructions below prepare for local signing and notarization. The current release workflow builds Windows only. [Release process](docs/RELEASE.md) · [Release checklist](docs/RELEASE_CHECKLIST.md) · [Validation status](docs/evidence/VALIDATION_STATUS.md)

OS checks for unsigned builds vary by platform.

| Platform | What users see | Fix |
|---|---|---|
| **Windows** | SmartScreen or Smart App Control may warn or block install or uninstall | Authenticode-sign the NSIS setup, `MockMate.exe`, and the bundled uninstaller |
| **macOS** | Gatekeeper: "Apple could not verify MockMate is free of malware" | Developer ID sign + notarize |

---

## Free unsigned personal-test builds

The latest published personal preview is [`personal-v1.6.15-1`](https://github.com/vsv2014/MockMate/releases/tag/personal-v1.6.15-1), from the [Personal Preview workflow](.github/workflows/personal-preview.yml). The separate [manual unsigned prerelease workflow](.github/workflows/unsigned-personal-prerelease.yml) uses tags such as `vX.Y.Z-personal.1`. These preview tracks produce unsigned Windows installers with SHA-256 checksums and use BYOK without an update feed. Windows protection features may warn or block an unsigned build. **Keep those controls enabled.**

## Windows Authenticode

### Before you buy: what changed in the rules (checked 2027-01-02)

The workflow below still describes a `.pfx` in repository secrets, because that is what
`electron-builder` and `scripts/require-windows-signing.mjs` consume today. Three industry
rules now decide whether you can actually supply one:

- **Private keys must live in hardware.** Since 1 June 2023 the CA/Browser Forum Code
  Signing Baseline Requirements require the key on a FIPS 140-2 Level 2 / Common Criteria
  EAL4+ device. A standard OV certificate is therefore normally delivered as a **USB token
  or through the CA's cloud-signing service, not as a downloadable `.pfx`**. Confirm the
  delivery format with the CA *before* paying, then pick the integration path below.
- **Validity is capped at 460 days** for certificates issued on or after 1 March 2026 —
  plan an annual renewal, and ask whether the renewed certificate keeps the same subject
  and key lineage, because a new subject resets SmartScreen publisher reputation.
- **EV no longer bypasses SmartScreen.** That behaviour was removed in 2024; every signed
  file builds reputation through clean installs over time. EV also requires a registered
  organization, so for an individual developer an **OV (standard) certificate is the option**.

| Option | Approximate cost | Available to an individual in India | Key delivery | Fit with this repo |
| --- | --- | --- | --- | --- |
| Azure Artifact Signing (formerly Trusted Signing) | ~$9.99/month, 5,000 signatures | **No** — individuals only in the US/Canada; organizations in a fixed country list (US, CA, EU, UK, AU, NZ, JP, KR, SG, CH, NO, IL) | Service-side, no token | Needs a workflow rewrite to the Artifact Signing `signtool` plug-in; also needs a paid (non-trial) Azure subscription |
| **Standard OV certificate** (DigiCert, Sectigo, GlobalSign, SSL.com) | ~$130–300/year (list prices vary; SSL.com was quoted at $129, DigiCert $696) | **Yes** | USB token, cloud HSM, or CA CLI; occasionally a software file | **Recommended path.** Either works unchanged if the CA gives you a file-based certificate, or needs one of the two integrations below |
| EV certificate | ~$350+/year | No (registered organizations only) | Hardware token | Not worth it for SmartScreen purposes anymore; only if an enterprise customer's procurement demands it |
| Microsoft Store (MSIX) | Store registration fee only | Yes | Microsoft re-signs MSIX | Not applicable: MockMate ships an NSIS `.exe`, and the Store does not re-sign MSI/EXE installers |

Sources to read before deciding: [Microsoft — code signing options for Windows app
developers](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options)
· [Azure Artifact Signing](https://azure.microsoft.com/en-us/products/artifact-signing)
· [CA/Browser Forum code signing baseline requirements](https://cabforum.org/working-groups/code/certification-practices/)
· [GitHub — encrypted secrets for Actions](https://docs.github.com/en/actions/reference/encrypted-secrets)

### Integration paths for this repository

1. **File-based certificate (current workflow, zero code change).** If the CA issues an OV
   certificate you may hold as a PKCS#12 file, follow the three steps below. This is the
   only path where `WIN_CSC_LINK` is the right shape.
2. **Hardware token or CA cloud signer on a self-hosted runner.** Keep the token on one
   dedicated Windows machine, register it as a [self-hosted
   runner](https://docs.github.com/en/actions/hosting-your-own-runners/managing-self-hosted-runners/about-self-hosted-runners),
   and set `WIN_CSC_KEY_PASSWORD` plus the CA's signer configuration instead of a base64
   `.pfx`. `release.yml` runs on `windows-latest`; moving it to your own runner is an
   edit to that one job header, and the signature-verification step stays authoritative.
3. **CA CLI signing inside the workflow.** Use the CA's command-line signer
   (for example a REST/HSM client) in a step between *Build signed Windows installer* and
   *Verify Authenticode signatures and publisher*, and set `build.win.signAndEditExecutable`
   accordingly. Do not delete the verification step — it is what proves the artifact the
   publish job stages was actually signed by `MOCKMATE_WINDOWS_PUBLISHER`.

Whichever path you pick, always timestamp (`/tr` with `/td SHA256`) and sign the inner
executables before the installer; a signature without a timestamp dies with the
certificate's expiry.

### Prerequisites

1. An **Authenticode code-signing certificate** as a `.pfx` / `.p12`
   - The current workflow takes a trusted PKCS#12 certificate and password. A hardware-backed or remote signer needs a compatible integration and its own release validation.
2. Set the Actions variable `MOCKMATE_WINDOWS_PUBLISHER` to the **exact** subject from a signed Windows executable, as reported by `(Get-AuthenticodeSignature .\MockMate.exe).SignerCertificate.Subject`. CI configures the updater's expected publisher and checks the actual signer on both binaries.

### Step 1 — Base64-encode the `.pfx`

```powershell
# PowerShell
[Convert]::ToBase64String([IO.File]::ReadAllBytes(".\codesign.pfx")) | Set-Clipboard
```

```bash
# macOS
base64 -i codesign.pfx | pbcopy
```

### Step 2 — Add GitHub repository secrets

Repo → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret name            | Value                                      |
| ---------------------- | ------------------------------------------ |
| `WIN_CSC_LINK`         | Base64 of the `.pfx` / `.p12`              |
| `WIN_CSC_KEY_PASSWORD` | Password for that PKCS#12 file             |

Also add the repository **Actions variable** `MOCKMATE_WINDOWS_PUBLISHER` (exact certificate subject). The release workflow fails before publication if any of these three values is missing, and verifies both installer and app signatures afterward.

### Step 3 — Release

Follow the signed release sequence for a new tag matching the reviewed package version. The Windows job verifies the installer and app signatures and runs packaged smoke before publication. Check the bundled uninstaller and test install, upgrade and rollback on a Windows device. A valid publisher signature does not guarantee a warning-free install. [Release process](docs/RELEASE.md#release-sequence)

### Verifying a Windows build

```powershell
Get-AuthenticodeSignature .\MockMate-Setup-X.Y.Z.exe | Format-List Status, SignerCertificate, StatusMessage
# Expect Valid and the configured publisher subject.
```

### About "Modify" being greyed out

That is **expected** for our NSIS installer. Windows Installer **Modify/Repair** is an MSI concept; electron-builder NSIS registers `NoModify=1`. Reinstall / uninstall + install is the supported path. Signing does not enable Modify — and we intentionally leave it disabled so Settings doesn't offer a broken Modify action.

### Stuck unsigned uninstall (dev machine)

If Smart App Control blocks an old unsigned uninstaller, keep it enabled. On an isolated development machine, review the [force-uninstall script](scripts/force-uninstall-windows.ps1) before using it. It can remove MockMate program folders, updater files, shortcuts and matching uninstall registry entries. Check its scope before using it on a machine with another MockMate installation.

---

## macOS Developer ID + notarization

### Prerequisites

1. **Apple Developer Program membership.** [Apple Developer Program](https://developer.apple.com/programs/)

### Step 1 — Create a "Developer ID Application" certificate

> Do this on a Mac (Keychain Access is required to export the `.p12`).

1. Go to https://developer.apple.com/account/resources/certificates/list
2. Click **+**, choose **Developer ID Application**, follow the prompts
   (you'll upload a Certificate Signing Request created via
   *Keychain Access → Certificate Assistant → Request a Certificate from a Certificate Authority*).
3. Download the resulting `.cer` and double-click to install it into your **login** keychain.
4. In **Keychain Access**, find *"Developer ID Application: <Your Name> (TEAMID)"*,
   right-click → **Export** → save as `cert.p12` and set an export password.

### Step 2 — Base64-encode the certificate

```bash
base64 -i cert.p12 | pbcopy   # copies the base64 blob to your clipboard
```

### Step 3 — Create an app-specific password for notarization

1. Sign in at https://account.apple.com → **Sign-In and Security → App-Specific Passwords**.
2. Generate one (label it e.g. "MockMate notarization"). Copy the value.

### Step 4 — Find your Team ID

It's the 10-character code shown at https://developer.apple.com/account
(top-right, "Membership details") — also the `(TEAMID)` in your certificate name.

### Step 5 — Prepare local signing and notarization

Provide the Developer ID identity and the Apple notarization credentials to the local macOS build. Keep the certificate, export password and app-specific password in secure storage. The repository's Windows release workflow will not consume macOS signing credentials. A future macOS release workflow needs its own signing, notarization, upgrade and rollback validation before publication.

### Verifying locally (optional, on a Mac)

```bash
codesign --verify --deep --strict --verbose=2 /Applications/MockMate.app
spctl --assess --type execute --verbose /Applications/MockMate.app   # accepted, Notarized Developer ID
xcrun stapler validate /Applications/MockMate.app                    # validated
```

### Notes

- Hardened runtime entitlements: `build/entitlements.mac.plist`
- `notarize: true` in `package.json` uses Apple's `notarytool` (electron-builder 26)
