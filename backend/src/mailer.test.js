import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sendResetEmail, sendVerificationEmail } from './mailer.js'

const fetchMock = vi.fn()
let savedKey

beforeEach(() => {
  savedKey = process.env.RESEND_API_KEY
  process.env.RESEND_API_KEY = 're_test'
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  if (savedKey === undefined) delete process.env.RESEND_API_KEY
  else process.env.RESEND_API_KEY = savedKey
  vi.unstubAllGlobals()
})

describe('transactional email HTML', () => {
  it.each([
    ['reset', sendResetEmail],
    ['verification', sendVerificationEmail],
  ])('escapes the %s link before placing it in an HTML attribute', async (_name, send) => {
    await send('person@example.test', 'https://app.example.test/reset?token=abc&next=<script>alert(1)</script>\" onmouseover=\"alert(2)')
    const request = fetchMock.mock.calls[0][1]
    const html = JSON.parse(request.body).html
    expect(html).toContain('&amp;next=')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('&quot; onmouseover=&quot;')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('\" onmouseover=\"')
  })
})
