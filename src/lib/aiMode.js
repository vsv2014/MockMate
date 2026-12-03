// AI mode — managed-vs-BYOK, persisted per signed-in account.
import { getScopedItem, setScopedItem } from './accountScope'

export const MANAGED_AVAILABLE = String(import.meta.env?.VITE_MANAGED_AI_AVAILABLE || '').toLowerCase() === 'true'
const KEY = 'mm-ai-mode'
const GUEST_ACTIVE = 'mm-guest-active'
const LEGACY_GUEST_PREVIOUS = 'mm-guest-previous-ai-mode'

export function isGuestMode() {
  try { return localStorage.getItem(GUEST_ACTIVE) === '1' } catch { return false }
}

export function setGuestMode(active) {
  try {
    if (active) localStorage.setItem(GUEST_ACTIVE, '1')
    else localStorage.removeItem(GUEST_ACTIVE)
    // Previous builds saved an installation-wide value that could overwrite the
    // next account's preference. Guest BYOK is now a temporary override.
    localStorage.removeItem(LEGACY_GUEST_PREVIOUS)
  } catch {}
}

export function getAiMode() {
  if (!MANAGED_AVAILABLE || isGuestMode()) return 'byok'
  const mode = getScopedItem(KEY, 'managed')
  return mode === 'byok' ? 'byok' : 'managed'
}

export function setAiMode(mode) {
  // A guest has no managed JWT. Refuse a UI/settings toggle that would otherwise put the app
  // into a permanently failing managed mode until the user signs in again.
  if (isGuestMode()) return mode === 'byok'
  return setScopedItem(KEY, MANAGED_AVAILABLE && mode !== 'byok' ? 'managed' : 'byok')
}

export const isManaged = () => MANAGED_AVAILABLE && !isGuestMode() && getAiMode() === 'managed'
