# Dependency provenance and license review

`npm run provenance:sbom` creates four ignored CI/local artifacts under `artifacts/`:

- `mockmate-desktop.sbom.cdx.json`, `mockmate-backend.sbom.cdx.json`, and `mockmate-mobile.sbom.cdx.json`: CycloneDX SBOMs generated from the exact root, backend, and mobile lockfiles with `npm sbom --package-lock-only --sbom-format=cyclonedx`.
- `mockmate.provenance.json`: an unsigned record of the repository, PR head SHA, checked-out/tested revision, SHA-256 digests of all three manifest/lockfile pairs and SBOMs, and per-SBOM component/license-metadata counts.

Desktop CI uploads these files as a short-lived CI artifact. On a pull request, the record identifies both the PR head SHA and the checked-out/tested revision. It is traceability evidence only: it is not a signed attestation, does not prove a reproducible build, and is not a legal opinion.

## Current lockfile snapshot

The December 17, 2026 dependency-refresh working-tree CycloneDX output contained 718 desktop, 147 backend, and 557 mobile dependency components. Six desktop components and three backend components had no CycloneDX license entry; the backend set is a subset of the desktop set. The mobile SBOM reported no components without license metadata. These generated artifacts are ignored and were produced before the dependency-refresh changes were committed; rerun `npm run provenance:sbom` after commit before treating provenance as release evidence.

| Component | Lockfile version | Evidence / follow-up |
|---|---:|---|
| `busboy` | 1.6.0 | Published manifest omits a license identifier; its package tarball includes MIT-form license text. Confirm and carry forward its notice. |
| `duck` | 0.1.12 | Published manifest says `BSD` without a specific SPDX variant. Confirm the applicable BSD terms and preserve the notice. |
| `parse-cache-control` | 1.0.1 | Published manifest omits a license identifier; its package tarball contains BSD-style license text. Confirm and carry forward its notice. |
| `rgbcolor` | 1.0.1 | Published metadata says `MIT OR SEE LICENSE IN FEEL-FREE.md`; the tarball contains the MIT license as an explicit option. Preserve its copyright and license text. |
| `sentry` | 0.50.0 | Published metadata declares `FSL-1.1-Apache-2.0`, whose license text is present but not represented in this CycloneDX entry. Review the source-available license terms and distribution obligations before shipping. |
| `streamsearch` | 1.1.0 | Published manifest omits a license identifier; its package tarball includes MIT-form license text. Confirm and carry forward its notice. |

All `resolved` URLs in the inspected root, backend, and mobile lockfiles use `https://registry.npmjs.org/`. Missing or ambiguous SPDX metadata is not proof of a licensing defect, but the SBOM must not silently turn it into a legal conclusion. Carry the relevant third-party notices into any bundle where required, and review metadata changes when dependencies are updated.

## Verification

Run `npm run provenance:sbom` after installing the exact lockfile. The script fails if npm cannot produce a valid CycloneDX SBOM for any package, if a root component's version/license does not match its manifest, or if the tested source revision or required digests are missing. It reports license metadata gaps rather than guessing or rewriting upstream license terms. Generated files are intentionally excluded from Git; preserve the artifact from the exact CI run used for review.

## Reliability follow-up

The December 17, 2026 dependency refresh upgraded root and backend direct dependencies, moved the mobile client from Expo SDK 57 to SDK 58, and refreshed each lockfile. The mobile React/React Native pins follow Expo 58's bundled native-module map (React 19.3.0 / React Native 0.88.2) rather than selecting a newer registry release outside that SDK pairing. On Node 24.21.0 / npm 11.21.3, clean `npm ci --ignore-scripts` installs succeeded for all three projects; the full root test suite (194 files passed, 1 skipped; 1,816 tests passed, 6 skipped), production build, Vite output check, API smoke (25/25), mobile typecheck and tests (16/16), and offline iOS/Android exports passed. Backend and mobile full audits report zero findings; the root production audit also reports zero. A full root audit reports 11 moderate findings and no high or critical findings, all in the Electron packaging/build-tool dependency tree. A root `tar@8.1.9` override clears the high node-tar advisory, but the remaining moderate findings involve packages in the current Electron Builder 26.18.0 tree (`@electron/asar`, glob/minimatch, rimraf/temp and related packages). npm's suggested audit remediation is to downgrade `electron-builder` to 24.13.3; no compatible newer Builder release was available in the registry during this refresh. We kept the latest direct toolchain and did not apply that downgrade or force additional major overrides without Windows/Linux packaging validation; revisit when a compatible upstream Builder release is available. The build reports an existing large-chunk warning. Install scripts were skipped for the clean installs, and a normal install attempt could not download `ffmpeg-static` from GitHub's `release-assets.githubusercontent.com` host (connection reset); consequently Electron/FFmpeg runtime artifacts and packaged desktop acceptance remain unverified.

A previously generated Linux validation ASAR was checked for the root MIT notice, the Kanit OFL notice, and packaged license files for busboy, streamsearch, duck, khroma and rgbcolor (including FEEL-FREE.md). That check predates this dependency refresh and is not evidence for a package built from the refreshed lockfile. Their presence does not independently establish that license terms have been legally fulfilled. Re-run packaging/license checks against the refreshed desktop artifacts before release. See [asset provenance](ASSET_PROVENANCE.md) for ownership follow-up.

## 2026-12-18 packaging advisory remediation

The stable `electron-builder@26.18.0` line still declares the old ASAR/universal chain. The root manifest now records narrowly reviewed overrides for `@electron/asar@4.3.4`, `@electron/universal@3.0.6`, `glob@14.0.9`, the builder's `minimatch@11.0.18`, and `rimraf@4.3.1`; `filelist` retains its compatible `minimatch@5.1.9`. These are packaging-tool dependencies, not runtime provider changes, and `electron-builder` was not downgraded to npm's suggested 24.13.3.

On December 18, 2026, the regenerated root lockfile passed `npm audit --audit-level=low` with **0 vulnerabilities** (the previous full audit had 11 moderate findings). Root production, backend, and mobile audits also passed. `npm run verify:platform`, the production Vite build/output checks, public-boundary checks, and a synthetic ASAR create/list/extract/stat fixture passed. The real `npx electron-builder --linux --dir --publish never` check reached the packaging phase but stopped while downloading Electron with `unable to verify the first certificate`; no packaged runtime or physical-device acceptance is claimed. Electron/FFmpeg install artifacts and Windows/macOS packaging remain external validation gates. `scripts/verify-platform-versions.mjs` now pins the override and resolved-version contract so CI catches a silent reversion.
