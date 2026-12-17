# Vitest 5 migration gate

Stack position: React 19 PR #56 -> Vitest 5.

## Target
- Vitest 5.1.2 stable
- Node 24.21.0
- Vite 8.4.4

## Original migration baseline
- 67 test files
- 482 tests

This is the historical PR #56 migration snapshot, not the current repository test count.

## Compatibility notes
- MockMate does not configure `isolate: false`; keep the default isolation model.
- Desktop tests continue to exclude `mobile/**`; the mobile workspace keeps its own verification command.
- Repository scan found no `vi.doMock` / `importOriginal()` usages on the pre-migration default branch, but the full suite remains authoritative.

## Dependency-refresh validation (December 17, 2026)
- Node 24.21.0 / npm 11.21.3; `npm ci --ignore-scripts` resolved all three lockfiles without peer errors.
- Full desktop suite: 194 test files passed, 1 skipped; 1,816 tests passed, 6 skipped.
- API smoke: 25/25 tests passed; Vite production build and output verification passed.
- Electron/FFmpeg install scripts and packaged-app checks remain unverified because the sandbox could not access GitHub's `release-assets.githubusercontent.com` host.

## Merge gate
- `verify:vitest5` passes on Ubuntu and Windows.
- `npm ci` resolves without peer errors.
- The current full test suite and API smoke pass on the required Node 24 runtime; the historical 67/482 snapshot is not a current-count requirement.
- Vite 8 output verification passes.
- Linux package/ASAR verification and Windows NSIS build + packaged `MockMate.exe` runtime smoke pass before release; the Electron binary could not be downloaded in this sandbox, so packaging acceptance remains pending.
- Track test discovery changes in CI and explain unexpected failures or count shifts.
