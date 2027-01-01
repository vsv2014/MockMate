import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('../public/auth-web.js', import.meta.url), 'utf8')
const apiBase = (origin, extra = {}, code = source) => {
  const url = new URL(origin)
  const window = { location: { origin: url.origin, protocol: url.protocol, hostname: url.hostname }, ...extra }
  new Function('window', code)(window)
  return window.MMAuth.API
}

describe('static site backend address', () => {
  it('uses the local backend during development', () => {
    expect(apiBase('http://localhost:4173')).toBe('http://localhost:4000')
  })

  it('never assumes the static host serves sign-in', () => {
    expect(apiBase('https://site.example', {}, source.replace(/var HOSTED_API = '[^']*';/, "var HOSTED_API = '';"))).toBe('')
  })

  it('uses the configured hosted backend without a trailing slash', () => {
    const configured = source.replace(/var HOSTED_API = '[^']*';/, "var HOSTED_API = 'https://api.example/';")
    expect(apiBase('https://site.example', {}, configured)).toBe('https://api.example')
  })
})
