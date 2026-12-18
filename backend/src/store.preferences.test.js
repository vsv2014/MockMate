import { describe, expect, it } from 'vitest'
import { toSafeUser } from './store.js'

describe('safe account preference serialization', () => {
  it('returns only valid hosted preference keys, not arbitrary local/profile data', () => {
    const user = toSafeUser({
      id: '64f000000000000000000001', email: 'test@example.invalid',
      preferences: {
        mobilePlaybook: 'rules', mobileResponseStyle: 'detailed',
        theme: 'dark', sttLanguage: 'en', profile: { resume: 'private' }, unknown: true,
      },
    })
    expect(user.preferences).toEqual({ mobilePlaybook: 'rules', mobileResponseStyle: 'detailed' })
    expect(user).not.toHaveProperty('preferences.profile')
    expect(user).not.toHaveProperty('preferences.theme')
  })
})
