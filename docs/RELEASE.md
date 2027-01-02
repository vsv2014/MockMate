# MockMate desktop release guide

> **Do not hand-edit version numbers, download links or checksums.** They are
> generated from [`release-metadata.json`](../release-metadata.json) by
> `npm run release:write`, and `npm run release:check` fails CI when any derived
> file drifts. See [release automation](RELEASE_AUTOMATION.md).

## Current release status

The validation record lists the published Windows preview and its assets, the latest source revision checked, the local candidate, and the physical acceptance still required. Use the release checklist for the artifact being considered. [Validation status](evidence/VALIDATION_STATUS.md) · [Release checklist](RELEASE_CHECKLIST.md)

The public download target is the explicit [v1.7.0 unsigned Windows x64 preview](https://github.com/vsv2014/MockMate/releases/tag/v1.7.0), published December 3. GitHub's generic `releases/latest` endpoint can omit prereleases or resolve to an assetless release; do not use it as a download button. macOS and Linux package targets are not current publicly downloadable installers.

Local session recording is Windows-first and source-only; it is **not** in v1.7.0. The recorder has no media-upload path; its app-managed media, manifests and retention preferences are encrypted at rest using per-scope keys wrapped by OS secure storage. New recordings persist only a local-user consent assertion, not verified proof of participant consent. Account retention choices apply to new recordings, and migrated legacy recordings remain protected until explicit adoption. MockMate does not send a recording notification to call participants; platform or OS indicators may vary. Do not advertise or ship it until participants have been informed and agreed, Windows packaging/capture/codecs pass, and the FFmpeg distribution review is complete. Physical Windows capture acceptance, packaged secure-storage verification and independent security/privacy review also remain open. Public release workflows fail closed until authorized maintainers record Windows acceptance and licensing approval using the `MOCKMATE_LOCAL_RECORDING_WINDOWS_ACCEPTED`, `MOCKMATE_LOCAL_RECORDING_VALIDATION_REFERENCE`, `MOCKMATE_FFMPEG_DISTRIBUTION_APPROVED` and `MOCKMATE_FFMPEG_LICENSE_REVIEW_REFERENCE` repository variables. Test/CI artifacts are not supported releases; follow their notices and do not redistribute the provisional FFmpeg build. See the [recording guide](LOCAL_SESSION_RECORDING.md).

### Coordinated 1.7.1 personal testing

Use the [test release guide](TEST_RELEASE_v1.7.1.md). This version is a source candidate, not a public release. The isolated Windows workflow additionally runs on the dedicated `release/test-v1.7.1` branch; production signing, FFmpeg licensing and physical acceptance gates remain unchanged.

### Public release metadata contract

`public/product-release.json` records the published tag, date, exact commit, installer name/URL, checksum URL and hash, channel, platform availability and source-only feature boundary. After authorized publication, verify actual release assets and update this record together with the static landing page, dashboard and README. Run `node scripts/verify-public-release.mjs` (also called by `verify:vite-output`). Do not change the public version merely because the source manifest changes. Preserve earlier evidence.

## Choose the distribution path

| Intended use | Workflow and trigger | Output |
| --- | --- | --- |
| Signed Windows production | [`release.yml`](../.github/workflows/release.yml). Push a matching `vX.Y.Z` tag on reviewed `main` history, dispatch with `tag` on current `main`, or merge an approved change to `.github/release-request.json`. | Public stable Windows x64 NSIS installer, `latest.yml` and blockmap. |
| Personal testing from a selected branch | [`manual-personal-preview.yml`](../.github/workflows/manual-personal-preview.yml). Dispatch **Build Isolated Windows Test Preview** from the branch under test. | Test-only Actions artifact containing an isolated BYOK installer, checksum and notice. The workflow publishes no GitHub Release. |
| Public numbered Personal Preview | [`personal-preview.yml`](../.github/workflows/personal-preview.yml). Manually dispatch on current `main` with `preview_number` from 1 to 999. | Public unsigned, isolated BYOK prerelease `personal-vX.Y.Z-N` with installer, checksum and notice. |
| Explicit public unsigned version | [`unsigned-public.yml`](../.github/workflows/unsigned-public.yml). Merge an approved update to `.github/unsigned-release-request.json` into current `main`. | Public unsigned, isolated BYOK prerelease `vX.Y.Z` with installer, checksum and notice. |
| Legacy personal-tag release | [`unsigned-personal-prerelease.yml`](../.github/workflows/unsigned-personal-prerelease.yml). Manually dispatch on current `main` with a fresh `release_tag` such as `vX.Y.Z-personal.1`. | Public unsigned prerelease with installer and checksum. The workflow retains the normal MockMate identity and base Windows signing configuration. |

Desktop CI attaches unsigned validation artifacts to runs. The Windows CI installer uses the normal MockMate app identity. Use an isolated Windows VM or profile for those artifacts. CI/test packages may carry the provisional `ffmpeg-static` binary; their workflow notices prohibit redistribution while licensing and Windows acceptance remain pending. Linux CI builds an unpacked runtime directory. Current desktop publication workflows produce Windows assets. macOS DMG/ZIP and Linux AppImage targets in the manifest require their own packaging and acceptance evidence. [Desktop CI](../.github/workflows/desktop-ci.yml) · [Package targets](../package.json)

## Release sequence

1. For a signed public Windows release, verify the reviewed commit and green Desktop CI. Update the changelog and keep `package.json.version`, the root lockfile version and `packages[""].version` equal to the planned `X.Y.Z`.
2. Configure the `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` secrets and the `MOCKMATE_WINDOWS_PUBLISHER` repository variable. Check [what changed in code-signing rules](../SIGNING.md#before-you-buy-what-changed-in-the-rules-checked-2027-01-02) first: since June 2023 the private key must live in hardware, so a downloadable `.pfx` for a standard OV certificate may not exist — pick one of the three integration paths in [SIGNING.md](../SIGNING.md#integration-paths-for-this-repository) before purchasing. The publisher must match the certificate’s exact subject. Signing settings are mandatory for this workflow. The optional `MOCKMATE_API_BASE` configures Managed AI and must be a hosted HTTPS service. Leave it empty to ship BYOK/local mode. [Signing configuration](../SIGNING.md)
3. Finish the applicable prepublication checks and use one authorized trigger from the table. Use a new immutable tag. A dispatch or release-request run requires current `main`. A tag push requires a commit in `main` history and the same package version.
4. The workflow checks provenance, dependency contracts, production audits, tests, API smoke, the production build, and the final configured application. It checks for valid Authenticode signatures and the configured publisher on the installer and packaged executable, then runs the packaged Windows smoke. The publish job stages exactly one `MockMate-Setup-X.Y.Z.exe`, one `latest.yml` and one blockmap and marks the release stable and Latest.
5. Verify the published tag, exact asset versions, Authenticode signer and updater hashes. Record the clean install, upgrade, rollback, local-data retention and relevant physical device results for the downloaded artifact. [Release checklist](RELEASE_CHECKLIST.md)

## Owner runbook: publishing the next Windows release

Everything below is owner-side: the agent session cannot read or write Actions
secrets/variables, cannot dispatch workflows, and cannot merge pull requests.

1. **Merge the reviewed pull request.** Both publishing workflows require current
   `main` HEAD, so nothing can be released from an unmerged branch.
2. **Get an installable candidate for ₹0 while the paid gates are open** — the
   isolated test preview never creates a release, and with `recording_disabled=true`
   it excludes `ffmpeg-static`, so it also skips the FFmpeg distribution gate:

   ```bash
   gh workflow run manual-personal-preview.yml -R vsv2014/MockMate --ref main \
     -f recording_disabled=true -f allow_known_advisories=false -f endurance_minutes=0
   gh run watch <run-id>
   ```

   Download `mockmate-isolated-windows-test-<run>` (14-day retention): unsigned
   `.exe`, `SHA256SUMS.txt`, `TEST-PREVIEW-NOTICE.txt` with the source ref and commit.
3. **Produce the two pieces of evidence the public gate demands** on a real Windows
   machine — the exact-binary FFmpeg licensing review (archive it; the version this
   branch ships is `ffmpeg-static@5.3.0`, GPL-3.0-or-later) and the clean
   local-recording acceptance run. Record both in `docs/evidence/<version>.md`.
4. **Configure the required Actions values** on
   [Settings → Secrets and variables → Actions](https://github.com/vsv2014/MockMate/settings/secrets/actions)
   and [`…/variables`](https://github.com/vsv2014/MockMate/settings/variables/actions):
   `MOCKMATE_FFMPEG_DISTRIBUTION_APPROVED=true`,
   `MOCKMATE_FFMPEG_LICENSE_REVIEW_REFERENCE`,
   `MOCKMATE_LOCAL_RECORDING_WINDOWS_ACCEPTED=true`,
   `MOCKMATE_LOCAL_RECORDING_VALIDATION_REFERENCE`, plus for the signed path
   `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` and `MOCKMATE_WINDOWS_PUBLISHER`. Purchase
   guidance and the three integration paths: [SIGNING.md](../SIGNING.md).
5. **Publish the signed stable release** once `package.json.version`, both lockfile
   fields and `.github/release-request.json` agree:

   ```bash
   gh workflow run release.yml -R vsv2014/MockMate --ref main -f tag=vX.Y.Z
   ```

   The job re-checks provenance, the dependency contracts, production audits, the
   test suite, the packaged FFmpeg binary, both Authenticode signatures, then runs the
   packaged Windows smoke before staging exactly one installer + `latest.yml` +
   blockmap and marking the release **Latest**. An unsigned public preview instead
   dispatches [`unsigned-public.yml`](../.github/workflows/unsigned-public.yml) with
   `approve_public_preview=true`.
6. **Close the loop on the published artifact:** verify the downloaded installer hash,
   run install/upgrade/rollback on a device, and write the tag, commit, run URL,
   SHA-256 and signer into ``docs/evidence/<version>.md`` and
   [VALIDATION_STATUS.md](evidence/VALIDATION_STATUS.md).
   [Release checklist](RELEASE_CHECKLIST.md)

## Other open pull requests against the same files

Three of us are landing on `main` at once, and two files collide mechanically:
`docs/ARCHITECTURE.md` (its `repo-facts` table is generated) and
`docs/evidence/VALIDATION_STATUS.md` (each PR prepends a dated section). The rule for
both: never hand-edit the generated table — resolve to one side, then run
`node scripts/generate-docs-facts.mjs` on the merged tree and commit that; for the
evidence file, keep every dated section and delete only the conflict markers.
`npm run verify:docs` is the arbiter. Tested recipes are recorded in the review
comments on [PR #233](https://github.com/vsv2014/MockMate/pull/233) and
[PR #235](https://github.com/vsv2014/MockMate/pull/235).

A merge that changes `.github/release-request.json` or
`.github/unsigned-release-request.json` **starts** the matching workflow; both stop
at `Require reviewed FFmpeg license` until step 4 lands, so an early merge fails
closed rather than publishing anything.

## Personal testing through Actions

1. Dispatch **Build Isolated Windows Test Preview** on the branch under test. Record the selected commit in the evidence. Leave `allow_known_advisories` off for a clean run. That flag permits only this test artifact to proceed after an audit failure, and the run still uploads the audit report. Set `endurance_minutes` to the intended elapsed run time when exercising the optional desktop/API soak. The soak uses no paid AI or audio calls.
2. Wait for the `isolated-personal-preview` job. Download `mockmate-isolated-windows-test-<run number>` within its 14-day retention period. Access follows repository and Actions permissions. The download contains the unsigned EXE, `SHA256SUMS.txt` and `TEST-PREVIEW-NOTICE.txt` with the source ref and commit.
3. Verify the checksum and manually install. This build has a separate app ID, shortcut and user-data directory. The job checks the installer and executable are unsigned and requires the packaged updater feed to be absent. Install a fresh artifact manually for later commits. Record device results against the installer hash. [Manual preview workflow](../.github/workflows/manual-personal-preview.yml)

The manual test workflow also accepts `recording_disabled=true` (or uses the dedicated `release/test-v1.7.1-no-recording` branch). This opt-in test profile removes the external FFmpeg dependency, disables new local capture/MP4 export in the main process and renderer, verifies the unpacked app/ASAR for excluded files, and preserves existing test recordings for cleanup. Its artifact is labeled `-no-recording`. This does not alter or satisfy the public distribution workflows' recording and licensing gates. Any future public recording-disabled channel requires a separate reviewed release workflow and exact-candidate acceptance.

## Public unsigned preview controls

A recorded `source_commit` names the reviewed candidate, not the commit the workflow builds. Both publishing workflows require current `main` HEAD, so the sha actually built is the merge commit; record it in `docs/evidence/<version>.md` together with the installer SHA-256 and the run URL.


For an explicitly authorized unsigned version release, set the manifest and lockfile versions in the reviewed pull request and update `.github/unsigned-release-request.json` with the matching `tag` and `"mode": "unsigned-public"`. The workflow reads `tag` and `mode`, while `source_commit` records provenance for readers. Reserve `.github/release-request.json` for signed releases. [Unsigned request workflow](../.github/workflows/unsigned-public.yml)

Dispatch the numbered preview with an unused `preview_number` for another preview of the same version. The explicit unsigned-version workflow is the only automatic publication path for an approved release request. Both isolated public workflows require production audits and packaged smoke, require a null publish configuration and reject updater sidecars in staging. Embedded `app-update.yml` inspection is advisory in those two workflows. Check the packaged metadata before distribution. The test-only audit override belongs to the Actions artifact flow. [Numbered preview workflow](../.github/workflows/personal-preview.yml) · [Public unsigned workflow](../.github/workflows/unsigned-public.yml)

The legacy personal-tag workflow explicitly rejects an embedded `app-update.yml` and stages only the EXE and checksum. It uses the normal MockMate identity and leaves the base manifest’s `forceCodeSigning: true` in place, which can block an unsigned package. Use the isolated Actions workflow for personal testing. [Legacy personal-tag workflow](../.github/workflows/unsigned-personal-prerelease.yml)

Use a new unused tag for every publication. Record the published asset names and verify the downloaded installer against its checksum. Automated packaged smoke, physical device acceptance and release signing each have their own evidence. [Validation status](evidence/VALIDATION_STATUS.md)