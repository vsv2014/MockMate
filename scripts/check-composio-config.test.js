import { describe, expect, it } from 'vitest'
import { evaluateComposioConfig } from './check-composio-config.mjs'

describe('evaluateComposioConfig', () => {
  it('is not ready when required server vars are missing', () => {
    const result = evaluateComposioConfig({})
    expect(result.ready).toBe(false)
    expect(result.checks.filter(c => c.status === 'missing').map(c => c.name))
      .toEqual(['COMPOSIO_API_KEY', 'COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID'])
  })

  it('is ready when both required vars are set (values never echoed)', () => {
    const result = evaluateComposioConfig({
      COMPOSIO_API_KEY: 'fixture-key-value',
      COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID: 'auth_fixture123',
    })
    expect(result.ready).toBe(true)
    expect(JSON.stringify(result)).not.toContain('fixture-key-value')
  })

  it('flags whitespace in the auth config id as invalid, not ready', () => {
    const result = evaluateComposioConfig({
      COMPOSIO_API_KEY: 'k', COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID: 'auth_fixture 123',
    })
    expect(result.ready).toBe(false)
    expect(result.checks.find(c => c.name === 'COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID').status).toBe('invalid')
  })

  it('treats the toolkit version as optional and warns on odd formats', () => {
    const unset = evaluateComposioConfig({ COMPOSIO_API_KEY: 'k', COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID: 'a' })
    expect(unset.checks.at(-1).status).toContain('unset')
    const odd = evaluateComposioConfig({
      COMPOSIO_API_KEY: 'k', COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID: 'a', COMPOSIO_GOOGLEDRIVE_TOOLKIT_VERSION: 'latest',
    })
    expect(odd.checks.at(-1).status).toContain('unexpected format')
    expect(odd.ready).toBe(true)
  })
})
