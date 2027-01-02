# Release automation

One file describes a release: [`release-metadata.json`](../release-metadata.json).
Everything a customer or contributor can see about "what version exists and where
do I download it" is generated from it by
[`scripts/release-metadata.mjs`](../scripts/release-metadata.mjs).

This exists because the previous process hand-edited the same facts in six
places. The README already carried `product-release:start/end` markers with no
writer at all, so the block was decoration and drifted by hand. Stale download
links outlived their release notes.

## The single source

```json
{
  "schemaVersion": 1,
  "repository": "vsv2014/MockMate",
  "sourceVersion": "1.8.0",
  "channel": "unsigned Windows x64 preview",
  "platforms": { "windows": "preview", "macos": "source-only", "linux": "source-only" },
  "published": {
    "tag": "v1.7.0",
    "date": "2026-12-03",
    "commit": "e411dcff790cf2c86e76e934598b4b61b571c14b",
    "installerAsset": "MockMate-Personal-Preview-1.7.0-UNSIGNED.exe",
    "sha256": "f49c50d8…",
    "manualUpdate": true,
    "byokOnly": true
  }
}
```

Two distinct concepts, and the generator enforces the distinction:

- **`sourceVersion`** — what the code in `main` is. Drives `package.json`,
  `package-lock.json`, `mobile/package.json`, `mobile/package-lock.json`,
  `mobile/app.json`.
- **`published`** — the newest artifact a human can actually download. May lag
  the source. Drives every download link, checksum link, `public/product-release.json`
  and the README "Get MockMate" block.

A published tag **may not be newer** than the source version; that guard stops the
"we published 1.9 before main was 1.9" class of mistake.

## Commands

```bash
npm run release:check     # CI gate: fails and names every stale file
npm run release:write     # regenerate every derived file
npm run release:audit     # advisory: list prose pages that still hardcode the tag

# start a new source version (no artifact published yet)
npm run release:write -- --set-version 1.9.0

# record an actual published artifact
npm run release:write -- --set-published v1.8.0 \
  --date 2027-01-10 --commit <40-hex-sha> --sha256 <64-hex> \
  --asset MockMate-Personal-Preview-1.8.0-UNSIGNED.exe
```

`--set-version` refuses to move the version backwards, and the asset name must
contain the tag's version — pointing a release page at the previous installer is
the exact failure this prevents.

## What is generated

| Target | Content |
| --- | --- |
| `package.json`, `package-lock.json` | `version` (and the lock's root package version) |
| `mobile/package.json`, `mobile/package-lock.json`, `mobile/app.json` | `version` / `expo.version` |
| `public/product-release.json` | `sourceVersion`, `channel`, `published.*` (URLs derived), `platforms`; hand-maintained sections such as `sourceFeatures` are preserved |
| `README.md` | `GENERATED: product-release` download block and `GENERATED: release-status` block |
| `public/download.html` | Generated release URLs and status; mobile source-versus-store disclosure |
| `public/landing.html`, `public/dashboard.html`, `public/changelog.html` | Current release status and download links; historical entries retained |
| `docs/DISTRIBUTION_REGISTRY.md` | `GENERATED: release-facts` table |

Download and checksum URLs are **derived** from `repository` + `tag` +
`installerAsset`, never stored, so a link can only be wrong if the tag or asset
is wrong.

## The manual remainder is counted, not hidden

`npm run release:audit` lists pages that still spell out the tag/version in
hand-written prose — marketing and guide copy that needs human wording, not a
template. Today that is **34 files / 91 occurrences**, concentrated in
`public/landing.html`, `public/docs/*.html`, `public/changelog.html`,
`public/dashboard.html` and `docs/guide/*.md`. The audit is advisory: generated
regions are stripped before counting, allowlisted history (`RELEASE_NOTES_*`,
`TEST_RELEASE_*`, `CHANGELOG`, the execution ledger, validation evidence) is
skipped, and it never fails a build. It exists so a release has a countable
to-do list instead of an unknown one.

Customer-facing current-version and download claims are now generated; the remaining copies may be historical or feature-specific and require editorial review.

## Line endings

A Windows checkout (`core.autocrlf=true`) has CRLF. Both generators normalize for
matching and restore the file's own endings, so a CRLF tree is either in sync or
genuinely drifted — never phantom drift, and never "found 0 blocks" on its own
file. Covered by tests in `scripts/release-metadata.test.js`.

## What is not generated — and must not be

- The `repo-facts` block in `README.md`/`docs/ARCHITECTURE.md` belongs to
  `scripts/generate-docs-facts.mjs`. The release generator refuses to touch it
  (asserted by test).
- `CHANGELOG.md`, release notes and `docs/evidence/**` are editorial history.
  Old versions there are correct, not drift.
- `.github/release-request.json` and `.github/unsigned-release-request.json` are
  per-release *inputs* that record which commit was requested; the generator does
  not rewrite them.

## Workflows must not hardcode versions

`release.yml` already derives the tag from `package.json` and the request file.
`npm run release:check` additionally fails if any `.github/workflows/*.yml` line
(non-comment) contains the current source version or published tag as a literal —
that is how a release job silently ships last month's tag. Derive it at runtime:

```yaml
- run: node -p "require('./package.json').version"
```

## Where the gate runs

| Surface | Command |
| --- | --- |
| Local full verify | `npm run verify` (includes `release:check`) |
| Desktop CI verify job | `npm run release:check` |
| Release provenance job | `npm run release:check` before the tag/version checks |
| Unit tests | `scripts/release-metadata.test.js` (26 tests) |

## Deliberately not automated

- Creating a GitHub release and uploading its installer remain guarded, explicitly authorized CI actions. Reconciliation only records an already-published, verified artifact.
- Signing, notarisation and physical-device acceptance cannot be generated. See
  `docs/RELEASE.md` and `docs/RELEASE_CHECKLIST.md`.

## Failure modes this closes

1. README download link pointing at the previous tag after a new release.
2. `package.json` and `package-lock.json` disagreeing (which `release.yml` then
   refuses — late, inside the release job).
3. Mobile manifest version drifting from desktop.
4. `public/product-release.json` claiming a version the repo is not at.
5. Markers with no writer (the original bug): a missing or duplicated block is a
   hard error naming the file, not a silent skip.
6. **The source file being invisible to git.** `release-metadata.json` first lived
   under `release/`, which `.gitignore` excludes as electron-builder output. Every
   local check passed, and CI failed with `ENOENT` because the file was never
   committed. A test now runs `git check-ignore` on it, so an ignored source file
   fails the suite instead of failing the release.

## Automatic public preview reconciliation

The public Windows preview publisher can be dispatched from **main** with
`approve_public_preview=true`: it derives its tag from the current source
version rather than editing last month's request. It still refuses an existing
tag and requires the reviewed FFmpeg distribution and physical recording gates.
Tagging source alone is not publication. Signed stable Windows distribution
remains a separate authorization/signing pipeline; this reconciler tracks the
isolated unsigned-preview channel only.

After a successful public preview publication, the publisher calls
`sync-release-metadata.yml` directly (release events created with the Actions
token do not reliably start another workflow). The same reconciliation is
available on a release event, manual dispatch, and daily schedule. It lists
GitHub releases including prereleases rather than using GitHub's stable-only
"Latest" endpoint. Only a newer numeric, non-draft prerelease at or below the
source version is considered; the exact tag commit must be an ancestor of main
and its package version must match. The installer, checksum and notice must
all be uploaded, no updater files are allowed, and the checksum must equal
GitHub's installer asset digest. A validation failure leaves the committed
metadata unchanged.

The job regenerates current website status, download links, README and
distribution registry, checks consistency, and makes a normal bot commit to
main **only when facts change**. No force push; branch protection or concurrent
main changes may reject the push, in which case review the failed run and rerun.
The daily job is a recovery path, not permission to publish. The website must
still successfully redeploy from main via its existing hosting integration;
the job polls the live release manifest and fails if it stays stale or unreachable. Set the public HTTPS origin using the optional `MOCKMATE_RELEASE_WEBSITE_URL` repository variable if the website moves. A successful commit alone is not evidence of a hosting deployment. Historical changelog entries remain
historical; feature acceptance, signing and store claims are not inferred.

## Exact-commit test candidates

Source version is coordinated across desktop and both mobile manifests/locks. Desktop-relevant merges to main also run the Windows packaged smoke workflow and retain an exact-commit validation artifact (not for public redistribution).
Mobile-relevant pushes to main now trigger the existing local Android APK
workflow (emulator startup smoke and SHA-256) and iOS simulator workflow
(native compilation and SHA-256) using the exact source commit. Look for
`mockmate-android-personal-<commit>` and
`mockmate-ios-simulator-<commit>` in their workflow artifacts (seven-day
retention). A desktop-only change does not invent a mobile native feature.
Android test APK signing may change between builds; this is not a stable
upgrade channel. Simulator ZIPs cannot install on iPhones. EAS signed-device
and store submission remain manual, separately authorized, credential-gated
actions, with physical device acceptance required. No paid provider, store or
EAS submission is triggered by these automatic candidate builds.
