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
| `public/download.html` | `GENERATED: release-urls` JS constants (`RELEASE_TAG`, `RELEASE_DATE`, `EXE`, `SUMS`, `SHA256`, …) |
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

Reducing that number means moving more copy behind markers; that is a content
decision, not a mechanical one, because those pages read better hand-written.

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

- Creating the GitHub release, uploading the installer and writing the checksum
  file stay human/CI actions: they publish to the world. The generator only makes
  the repository consistent *about* what was published, and refuses to claim a
  build exists when `published` is unchanged.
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
