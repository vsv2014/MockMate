# Dependency provenance and license review

`npm run provenance:sbom` creates four ignored CI/local artifacts under `artifacts/`:

- `mockmate-desktop.sbom.cdx.json`, `mockmate-backend.sbom.cdx.json`, and `mockmate-mobile.sbom.cdx.json`: CycloneDX SBOMs generated from the exact root, backend, and mobile lockfiles with `npm sbom --package-lock-only --sbom-format=cyclonedx`.
- `mockmate.provenance.json`: an unsigned record of the repository, PR head SHA, checked-out/tested revision, SHA-256 digests of all three manifest/lockfile pairs and SBOMs, and per-SBOM component/license-metadata counts.

Desktop CI uploads these files as a short-lived CI artifact. On a pull request, the record identifies both the PR head SHA and the checked-out/tested revision. It is traceability evidence only: it is not a signed attestation, does not prove a reproducible build, and is not a legal opinion.

## Current lockfile snapshot

The 2026-12-17 CycloneDX output contained 770 desktop, 158 backend, and 531 mobile dependency components. Five desktop components and three backend components had no CycloneDX license entry; the backend set is a subset of the desktop set. The mobile SBOM reported no components without license metadata.

| Component | Lockfile version | Evidence / follow-up |
|---|---:|---|
| `busboy` | 1.6.0 | Published manifest omits a license identifier; its package tarball includes MIT-form license text. Confirm and carry forward its notice. |
| `duck` | 0.1.12 | Published manifest says `BSD` without a specific SPDX variant. Confirm the applicable BSD terms and preserve the notice. |
| `khroma` | 2.1.0 | Published manifest omits a license identifier; its package tarball includes an MIT license file. Confirm and carry forward its notice. |
| `rgbcolor` | 1.0.1 | Published metadata says `MIT OR SEE LICENSE IN FEEL-FREE.md`; the tarball contains the MIT license as an explicit option. Preserve its copyright and license text. |
| `streamsearch` | 1.1.0 | Published manifest omits a license identifier; its package tarball includes MIT-form license text. Confirm and carry forward its notice. |

All `resolved` URLs in the inspected root, backend, and mobile lockfiles use `https://registry.npmjs.org/`. Missing or ambiguous SPDX metadata is not proof of a licensing defect, but the SBOM must not silently turn it into a legal conclusion. Carry the relevant third-party notices into any bundle where required, and review metadata changes when dependencies are updated.

## Verification

Run `npm run provenance:sbom` after installing the exact lockfile. The script fails if npm cannot produce a valid CycloneDX SBOM for any package, if a root component's version/license does not match its manifest, or if the tested source revision or required digests are missing. It reports license metadata gaps rather than guessing or rewriting upstream license terms. Generated files are intentionally excluded from Git; preserve the artifact from the exact CI run used for review.

## Reliability follow-up

The production desktop/backend audit gates remain at zero advisories. The mobile lockfile was updated within its existing dependency ranges for brace-expansion, compression, cross-spawn, node-forge, shell-quote, source-map-js, terser and ws (7.x and 8.x). The mobile production audit changed from 17 findings (2 critical, 7 high, 8 moderate) to 9 (0 critical, 2 high, 7 moderate). Expo and React Native versions were preserved. The remaining zod 3.x, glob/minimatch and uuid findings need a compatible upstream upgrade and physical mobile build acceptance; do not force an Expo downgrade or override across incompatible major versions. The desktop development-inclusive audit still reports 12 findings, including a high node-tar advisory; production packages passed, and builder/toolchain upgrades require separate packaging compatibility validation.

The Linux validation ASAR was checked for the root MIT notice, the Kanit OFL notice, and the existing packaged license files for busboy, streamsearch, duck, khroma and rgbcolor (including FEEL-FREE.md). Their presence does not independently establish that license terms have been legally fulfilled. See [asset provenance](ASSET_PROVENANCE.md) for ownership follow-up.
