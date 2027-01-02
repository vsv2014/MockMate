<p align="center">
  <img src="public/icon.svg" alt="MockMate" width="64" height="64">
</p>

# MockMate developer onboarding

Start with the [README](README.md) for source setup and the [architecture map](docs/ARCHITECTURE.md#13-code-ownership) for code ownership. [Agent workflow](AGENTS.md)

## Run locally

Use Node.js 24.x. Follow the lockfile install commands in [Run from source](README.md#run-from-source). `npm run electron:dev` starts Vite on port 5174 and opens Electron. Electron runs the local renderer API on port 3002 and, by default, the local account service on port 4000. A configured hosted account origin replaces the local account service. Restart Electron after main, preload, or local service changes.

`npm run dev` starts the local API and Vite without Electron. `npm run electron:dev:nosandbox` is a development troubleshooting command for isolated Linux environments where the Chromium sandbox blocks startup. Use `npm run doctor` and a normal sandboxed app for platform verification. [Desktop runtime](docs/ARCHITECTURE.md#2-desktop-runtime)

## Configure a test account

- Add your own AI provider key through Settings. The development-only `.env.example` contains the available overrides. Keep populated environment files out of git and release artifacts. Which key goes where (desktop vs dev `.env` vs hosted server) is summarized in [README → AI keys: where they go](README.md#ai-keys-where-they-go).
- Voice tests use Deepgram. Use a synthetic or consented fixture and verify the selected audio source in Ready Room.
- Managed AI requires a configured hosted backend and compatible renderer feature flag. Use the deployment guide for auth, metering, and transcription setup. [Hosted backend](docs/DEPLOY_BACKEND.md)
- Recover logs through **Settings → Export logs**. Use redacted diagnostics for debugging and issue evidence. [Diagnostics](docs/DIAGNOSTICS.md)

## Verify a change

| Surface | Command or check |
|---|---|
| Desktop unit/contract tests | `npm test` |
| Mocked API smoke | `npm run smoke:api` |
| Production renderer | `npm run build` then `npm run verify:vite-output` |
| Electron/dependency version contract | `npm run verify:platform` |
| Local Electron setup | `npm run doctor` |
| Combined local doctor/build/test gate | `npm run verify` |
| Mobile typecheck and domain tests | `npm --prefix mobile ci` then `npm run mobile:verify` |

Linux and Windows CI also exercise packaged entry points. OS permissions, audio, screen-share previews, installer upgrades, rollback, and credential storage require the relevant packaged-device checks. [Desktop CI](.github/workflows/desktop-ci.yml) · [Release checklist](docs/RELEASE_CHECKLIST.md)

## Agent Skills (standalone, no app required)

Public skills live in `skills/` and install with the standard skills CLI:

```bash
npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal   # GitHub route (after skills/ is on the default branch)
npx skills add ./skills/mockmate-design-rehearsal                   # local checkout route
npm run skill:validate    # spec + safety validation
npm run skill:package     # deterministic zip + manifest → skills/dist/ (gitignored)
```

Nine skills ship in `skills/` (design, HLD, role kit, coding, architecture
critique, behavioral, resume gap, technical communication, readiness). See
[skills/README.md](skills/README.md) for the index, update/uninstall
commands, and per-route verification status. Skill work does not require the
desktop build; desktop release blockers do not gate skill readiness.

## Choose the owner

- Route or UI work starts in the feature’s renderer directory. The account shell owns navigation and session lifetime.
- Changes to Live answer streaming, provider selection, local capture, and storage cross different runtime boundaries. Use the ownership table to find the existing module and nearby tests. [Code ownership](docs/ARCHITECTURE.md#13-code-ownership)
- Add pending work to the roadmap and exact results to the validation or review record. [Roadmap](docs/ROADMAP.md) · [Validation status](docs/evidence/VALIDATION_STATUS.md) · [Documentation index](docs/README.md)
