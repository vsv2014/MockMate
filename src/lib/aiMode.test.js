import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('uses BYOK temporarily in Guest and preserves each account’s saved AI mode', async () => {
  const memoryStorage = () => {
    const values = new Map()
    return {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key),
    }
  }
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.stubEnv('VITE_MANAGED_AI_AVAILABLE', 'true')
  vi.resetModules()
  const { setActiveAccountScope, clearActiveAccountScope } = await import('./accountScope.js')
  const { getAiMode, setAiMode, setGuestMode } = await import('./aiMode.js')

  setActiveAccountScope('account-a')
  setAiMode('managed')
  setActiveAccountScope('account-b')
  setAiMode('byok')
  clearActiveAccountScope()
  setGuestMode(true, getAiMode())
  expect(getAiMode()).toBe('byok')
  expect(setAiMode('managed')).toBe(false)

  setActiveAccountScope('account-b')
  setGuestMode(false)
  expect(getAiMode()).toBe('byok')
  setActiveAccountScope('account-a')
  expect(getAiMode()).toBe('managed')
})
