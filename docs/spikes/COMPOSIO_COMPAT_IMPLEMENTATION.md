# Connector compatibility spike — evidence ledger

**Offline preview baseline:** MockMate main commit 42034a280bc72f00833c7c31e1bd61091fea6503.

This ledger records inert source-preview normalization and tests at the stated baseline. Use the [spike README](../../spikes/composio-compat/README.md) for runnable code and the [native connector guide](../TRACK_B_CONNECTED_ACCOUNTS_OAUTH.md) for the desktop product.

| Gate | Status | Evidence |
|---|---|---|
| Source normalization / 500-char escaped preview | Implemented; CI result pending | preview.mjs, preview.test.mjs |
| 250 KiB source cap; no silent truncation | Implemented; CI result pending | preview.mjs |
| Version/hash race detection | Implemented; CI result pending | preview.test.mjs |
| MockMate account ID precheck | Prototype only; **not production auth** | preview.mjs |
| Composio SDK package and desktop JavaScript runtime compatibility | Fixture implemented; CI pending | Exact `@composio/core@0.35.0` development dependency with `@composio/client@2.6.1`; `npm run verify:composio-sdk` imports its public `Composio` export under Node 24 and Electron 45 Node mode on Linux and Windows CI. The fixture does not construct a client or make network calls. |
| Provider-level OAuth scopes per action | PENDING | Requires actual consent and configuration |
| Connect Link on packaged Windows | PENDING | Requires real Windows test |
| Project key safeStorage / hosted secret | PENDING | No credential connected |
| A/B user isolation through authenticated gateway | PENDING | No gateway integrated |
| Real account disconnection/revocation | PENDING | No SDK connected |
| Provider retention and quota | PENDING | Needs legal / pricing review |
| Live p95 unchanged | Design only | No Live files modified |

**STOP:** Do not start authenticated Phase 1 until all mandatory scope, security, compatibility and packaged-Windows evidence is collected. No automatic sending, applying, or mutations.

## Compatibility boundary

The compatibility fixture intentionally stops at the module boundary. It checks the exact SDK and transitive client versions in the lockfile, ensures both remain development-only, and imports the public API in the two JavaScript runtimes used by desktop development. This detects ESM, Node-engine, export-shape, and Electron-runtime regressions without credentials or provider traffic.

It is not evidence that OAuth, Connect Link, provider actions, telemetry, token custody, revocation, or a packaged renderer/main-process integration works. Those paths require an approved project, dedicated test accounts, least-privilege scopes, a telemetry/privacy review, and real Windows/macOS trials. The production gateway therefore remains native and the Composio SDK is not imported by application code.

This branch deliberately does not modify ARCH/ABL or renderer document storage. It is separate from the Promptfoo branch; do not merge production connectors without renewed review.
