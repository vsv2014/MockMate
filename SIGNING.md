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
