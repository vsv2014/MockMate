import { describe, expect, it } from 'vitest'
import { parseEntitlementArgs } from './partner-entitlement.mjs'

describe('partner-entitlement CLI argument parsing', () => {
  it('parses grant with per-search cap and optional lifetime budget', () => {
    expect(parseEntitlementArgs(['grant', 'user-a', '1000'])).toEqual({
      command: 'grant', userId: 'user-a', maxUnits: 1000, budgetUnits: null,
    })
    expect(parseEntitlementArgs(['grant', 'user-a', '1000', '5000'])).toMatchObject({ budgetUnits: 5000 })
    expect(parseEntitlementArgs(['revoke', 'user-a'])).toEqual({ command: 'revoke', userId: 'user-a' })
    expect(parseEntitlementArgs(['show', 'user-a'])).toEqual({ command: 'show', userId: 'user-a' })
  })

  it('rejects missing or non-positive units and malformed user ids', () => {
    expect(() => parseEntitlementArgs(['grant', 'user-a'])).toThrow(/positive integer/)
    expect(() => parseEntitlementArgs(['grant', 'user-a', '0'])).toThrow()
    expect(() => parseEntitlementArgs(['grant', 'user-a', '10.5'])).toThrow()
    expect(() => parseEntitlementArgs(['grant', 'user-a', '100', '-1'])).toThrow()
    expect(() => parseEntitlementArgs(['grant', '../etc', '100'])).toThrow(/Usage/)
    expect(() => parseEntitlementArgs([])).toThrow(/Usage/)
  })
})
