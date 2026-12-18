# Single product core

MockMate has one product codebase with desktop, hosted, serverless, and mobile runtimes. “Shared” means one accountable implementation of a cross-runtime rule; it does not mean forcing every platform detail into one module.

## Invariants

1. **One rule, one owner.** Constants, validation, normalization, generation fencing, transport framing, and retention rules have a canonical path.
2. **Adapters preserve surfaces.** Legacy exports, HTTP payloads, storage keys, and UI behavior remain compatible while delegating to that owner.
3. **No shadow core.** A consumer must not keep a second copy because its import path, module system, or test setup is inconvenient. Fix the adapter/build configuration instead.
4. **Platform privileges stay platform-side.** Node builtins, Electron APIs, Mongo, provider credentials, SecureStore, and native capture do not move into runtime-neutral shared code.
5. **Test code is not production core.** Reusable test scenarios live in test utilities with declarations where needed; they do not become mobile/desktop runtime dependencies.
6. **Evidence stays exact.** A green test on one runtime or an earlier commit does not certify another runtime or a later head.

## Allowed differences

Platform adapters may intentionally retain different storage technology, secure-storage failure UX, native permissions, payload wrappers, provider policy, and release availability. Record those differences in field 8 of the [ten-field contract record](../../PULL_REQUEST_TEMPLATE.md#cross-platform-contract-record). Do not erase a real platform boundary in the name of centralization.

## Prohibited shortcuts

- Copying a shared module into `src/`, `backend/`, or `mobile/` and changing only its import paths.
- Maintaining parallel constants or validators and checking only that their current values match.
- Adding an unowned duplication allowance to make a copied implementation pass CI.
- Treating a re-export without consumer coverage as proof that legacy behavior is preserved.
- Claiming that a static boundary scan replaces Expo exports, packaged Electron smoke tests, or device acceptance.

The enforcement layers are complementary: [ownership map](OWNERSHIP_MAP.md), `verify:architecture`, `verify:duplication`, module graphs, runtime tests, and packaged/device evidence.
