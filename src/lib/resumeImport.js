import { activeAccountScope } from './accountScope.js'

/**
 * Commit a resume edit only while the originating account is still active.
 * The explicit currentScope argument keeps the guard deterministic in tests.
 */
export function commitResumePatch(scope, patch, onPatch, currentScope = activeAccountScope()) {
  if (scope !== currentScope) return { ok: false, reason: 'account_changed' }
  try {
    if (onPatch(patch) === false) return { ok: false, reason: 'save_failed' }
    return { ok: true }
  } catch {
    return { ok: false, reason: 'save_failed' }
  }
}
