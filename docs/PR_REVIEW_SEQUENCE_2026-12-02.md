# MockMate PR review sequence

GitHub `main` moved from `68869c6` to `3a2e831` after both OAuth PRs merged on December 2. GitHub listed zero open PRs at the post-merge check. Both heads passed `verify-desktop` and `windows-tests` before merge. Native OAuth and keyring acceptance remains open.

| Merged PR | Exact head | Merge commit | Remaining acceptance |
|---|---|---|---|
| [#174](https://github.com/vsv2014/MockMate/pull/174) | `1771925` | `988256e` | Packaged credential storage using a real supported keyring, including the path where secure storage is unavailable. [CI](https://github.com/vsv2014/MockMate/actions/runs/44862285800) |
| [#175](https://github.com/vsv2014/MockMate/pull/175) | `da722b8` | `3a2e831` | Dedicated-account OAuth and keyring acceptance, including session changes during authorization or refresh. [CI](https://github.com/vsv2014/MockMate/actions/runs/46808144427) |

Both PR heads are also ancestors of local candidate `528d88e`. A three-way merge check with `3a2e831` reproduced the exact `528d88e` source tree. Use the merged base for upcoming review branches so they show only their intended changes. [Post-merge bug hunt](LIFECYCLE_BUG_HUNT_2026-12-02.md#post-merge-feature-and-architecture-audit)

## Work that can move now

- **API disconnect handling** has an independent local branch based on `68869c6`, `engineering/api-disconnect-review` at `4f7ef27`. It touches ten API files and includes blocking hints and web grounding, embeddings and reservation settlement, and Duo report cancellation. The branch passed 1,188 tests, eight API smoke checks and Vite build/output at that revision. Refresh it against the merged default branch for review.
- **Packaging and dependency fixes** have separate local candidates, `engineering/mongo-package-smoke` at `d42269d` and `engineering/desktop-dependency-security` at `fa5bc4d`. Keep runtime and dependency review separate from connector and UI approval. Exact packaged Windows and macOS checks remain.
- **Desktop lifecycle** at `engineering/desktop-lifecycle-bug-hunt` is an integration branch. It spans 95 changed files against `68869c6`, including the now-merged OAuth work, dependency and packaging changes, security/cancellation fixes, and renderer work. After refreshing the base, review account/storage safety, capture and Live audio behavior, and workspace/overlay UI in separate changes.

## Refactoring

The renderer refactor is on `engineering/desktop-renderer-boundaries`, stacked on lifecycle candidate `e01bf00`. Overlay, screen analysis and code display now live in dedicated components. Live imports those components directly, removing the import cycle with `App.jsx`. The initial extraction preserved the four moved component bodies and App's named exports for existing fixtures and consumers.

The resize follow-up reproduced two bugs on base `e3c8a49`. An unrelated pointer could resize the overlay and could end the active resize on either surface. `src/lib/useWindowResize.js` now owns pointer tracking and cleanup, `src/lib/windowResizeGeometry.js` owns the existing size calculations, and `src/WindowResizeHandles.jsx` renders the existing overlay and desktop hit areas. Desktop Live Notes now mounts one set of resize handles.

The initial extraction passed the mocked Kit → Solo → saved feedback browser flow. The resize follow-up passed 1,384 tests, eight API smoke checks, the production build, Vite output verification and platform dependency verification. Chromium with a mocked Electron bridge verified first-run overlay and dashboard pointer ownership, stopping on mode changes, collapse and restore, Live at seven window sizes, and one set of resize handles after ending Live. `npm run doctor` remains blocked by this workspace's Chromium SUID sandbox configuration. Physical Windows and macOS resize checks remain open. The prepared branches remain local.

### Ownership pass on `4ebb467`

| Area | Completed | Verification |
|---|---|---|
| Settings and Sessions | `src/settings/SettingsScreen.jsx` owns the view and controls. `src/sessions/` owns History state, the list and the detail screen. The shell still owns the account, diagnostics, and navigation. | Paging and stale-result fixtures follow the moved controller. The browser fixture verified Kit → Solo → saved detail after reload, Home → saved detail, an account-scoped Settings preference, update dispatch and export feedback. |
| Live | `src/live/LiveSetup.jsx` owns setup and its private form controls. `src/LiveCompanion.jsx` still owns run activation and provisional persistence. | Setup body matched the base after the rename. The browser fixture started and ended mocked Live, checked seven overlay sizes, and confirmed Notes displayed one set of resize handles. |
| Electron | `electron/local-service-probe.cjs` owns port preflight and PID-verified readiness. Service startup and exit handling remain in `electron/main.cjs`. | Moved functions and startup callers matched the base. Loopback tests verify the occupied-port error, continued service from the current listener, and release after a free-port probe. |
| API | `api/_lib/routePolicy.js` owns the operation map, reasoning decoration and provider failure classification. Express and serverless share this definition. | Policy, handler bodies and Vercel routing matched the base. API smoke and policy tests passed. |

The combined change passed 1,385 tests across 161 files, eight API smoke checks, production build and output verification, the platform dependency check, and the personal-preview contract. A static relative-import walk found no cycles in 118 renderer-reachable JavaScript files. The Chromium fixtures used mocked services and a mocked Electron bridge. The workspace's Linux SUID sandbox blocked the Electron bootstrap check. Native Windows/macOS, mobile-device and live-provider acceptance remain open.

### Remaining refactors

1. Move App's screenshot orchestration as one boundary. Retain one native listener and preserve run identity, queue order, abort, cache, undo and stale-result checks. The existing screen analysis harness covers those invariants.
2. Move Live audio and journal work in separate changes around the existing `LiveSessionController`. Solo's setup JSX can move separately after establishing render parity for its typed and voice paths. Keep the shared interview config, document controls and feedback renderer.
3. Keep connector credential storage, request ownership and gateway commit ordering in separate reviews. The renderer's shared sync delivery now leaves account and Live guards and user-facing results with each caller.
4. Extract session metrics file operations separately from IPC and account verification. The post-merge local pass covers stale updater replay after unsubscribe and during a newer live update.
5. Share provider discovery response construction once both Express and serverless response shapes have parity coverage. Exercise the mobile caller contract when its endpoints change, since API-only changes do not trigger Mobile CI.

### Duplication and conditional writes on `8990f16`

The audit hashed all 542 tracked files and yielded two byte-identical pairs. `assets/icon.png` supplies the packaged and native window icon. `public/icon.png` supplies the renderer URL. `public/media/card-solo-practice.png` and `public/media/og-social.png` serve the landing card and linked social previews. The refactor retained those paths. A second scan compared runs of at least eight matching nonblank, whitespace-normalized source or workflow lines outside tests and fixtures. It found 39 candidate pairs at the base and 37 at `6fdc7b3`. Semantic review also examined shorter control-flow and storage-writing routines.

| Area | Consolidated behavior |
|---|---|
| Conditional writes | Legacy migrations use one copy, read-back, and remove rule. A no-op document and History parse was removed. Saved Live scoring uses one policy for complete records, transcript comparisons, and scoring, with transactions and verification in the existing storage adapters. |
| Connector sync | Both renderer callers apply an approved update before acknowledging the exact revision. The shared sequence handles deferred and superseded work and sends best-effort failure reports. Caller-specific scope, Live limits, and status reporting remain at the entry points. Manual sync skips its refresh if the account changes during the final acknowledgement. |
| Electron IPC | One preload subscription helper preserves each event's existing arguments and listener removal. Updater status replay still uses its existing query. |
| API | Hosted and email-verification flags use the same parser. Streaming and blocking hints share screen context preparation, with independent response and cancellation handling. |
| Exports | Text and résumé PDF downloads reuse the same anchor dispatch and object URL cleanup. |

The combined change passed 1,425 tests across 164 files, eight API smoke checks, the production build, Vite output verification, platform dependency verification, and the personal-preview contract. The root production dependency audit reported zero vulnerabilities. Seven synthetic IPC traces matched the old and new connector callbacks, with a separate late-account trace confirming the new refresh guard. An Electron 44 Node-mode ASAR fixture loaded the shared scoring policy through the SQLite worker and verified stale transcript rejection and persistence. Chromium with mocked services rechecked Kit → Solo → saved History after reload, Settings actions, and Live setup through Notes. The Linux SUID sandbox still blocks the GUI bootstrap check. Native Windows/macOS and real connector/provider acceptance remain open.

Larger remaining candidates include STT socket and retry logic in `src/useDeepgram.js` and `src/useSystemAudio.js`, and build/staging steps shared by preview workflows. The existing STT hooks use distinct capture and speaker handling. Preview workflows use distinct provenance, publishing and updater rules. CLI writers also share package/lock/env serialization. Start with shared leaf operations and cover each entry point before widening either change. Mobile setup and interview inputs share style values. A mobile edit can move them into the existing theme once the device typing flows are exercised.

Two separate reliability findings remain. A pending updater status replay can call its subscriber after cleanup. The isolated personal and public preview workflows inspect embedded updater metadata in advisory mode. They can pass when packaged metadata is present. A future change can gate the embedded feed explicitly while retaining current treatment of unstaged sidecars.
