import { describe, expect, it } from 'vitest'
import { appendQueryParameter, makeAuthEmailLink } from './authLinks.js'

describe('auth credential URL construction', () => {
  it('preserves existing query parameters and places the credential before a fragment', () => {
    expect(makeAuthEmailLink('https://app.example.test/verify.html?source=email#form', 'verify_token', 'raw-token'))
      .toBe('https://app.example.test/verify.html?source=email&verify_token=raw-token#form')
    expect(makeAuthEmailLink('https://app.example.test/reset.html?token=old&source=email', 'token', 'new token'))
      .toBe('https://app.example.test/reset.html?token=new+token&source=email')
  })

  it('supports custom-scheme OAuth redirects without dropping existing parameters', () => {
    expect(appendQueryParameter('mockmate://auth?source=google', 'token', 'jwt.value'))
      .toBe('mockmate://auth?source=google&token=jwt.value')
  })

  it.each(['javascript:alert(1)', 'https://user:secret@example.test/verify', 'not a URL'])(
    'rejects unsafe auth link base %s', value => {
      expect(() => makeAuthEmailLink(value, 'token', 'raw')).toThrow(/Auth link base|Invalid URL/)
    },
  )

  it('rejects insecure links when HTTPS is required and loopback outside development', () => {
    expect(() => makeAuthEmailLink('http://example.test/verify', 'token', 'raw', { requireHttps: true }))
      .toThrow(/HTTPS/)
    expect(() => makeAuthEmailLink('http://localhost:5174/verify.html', 'token', 'raw', {
      requireHttps: true, allowLoopbackHttp: false,
    })).toThrow(/HTTPS/)
    expect(makeAuthEmailLink('http://localhost:5174/verify.html', 'token', 'raw', { requireHttps: true }))
      .toBe('http://localhost:5174/verify.html?token=raw')
  })
})
