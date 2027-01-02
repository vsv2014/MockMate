import { describe, expect, it, vi } from 'vitest'
import {
  createReactiveResumeClient,
  decryptConnectorKey,
  encryptConnectorKey,
  normalizeReactiveResumeOrigin,
  previewReactiveResume,
  validateReactiveResumeApiKey,
} from './reactiveResume.js'

const secret = 'x'.repeat(48)
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json' },
})

const resumeData = {
  basics: { name: 'Ada Example', headline: 'Backend Engineer' },
  sections: {
    experience: {
      title: 'Experience',
      items: [{
        id: 'exp-1', position: 'Senior Engineer', company: 'ExampleCo',
        period: '2024 — Present', description: 'Built APIs.',
      }],
    },
  },
}

describe('Reactive Resume connector primitives', () => {
  it('encrypts API keys at rest and round-trips only with the server secret', () => {
    const encrypted = encryptConnectorKey(secret, 'rr_syntheticsecretvalue')
    expect(encrypted).not.toContain('rr_synthetic')
    expect(decryptConnectorKey(secret, encrypted)).toBe('rr_syntheticsecretvalue')
    expect(() => decryptConnectorKey('y'.repeat(48), encrypted)).toThrow()
    expect(() => encryptConnectorKey('short', 'rr_x')).toThrow(/not configured/)
  })

  it('restricts instance origins to the operator allowlist (SSRF guard)', () => {
    expect(normalizeReactiveResumeOrigin('', {})).toBe('https://rxresu.me')
    expect(normalizeReactiveResumeOrigin('https://rxresu.me/', {})).toBe('https://rxresu.me')
    expect(() => normalizeReactiveResumeOrigin('https://internal.example/', {})).toThrow(/not enabled/)
    expect(normalizeReactiveResumeOrigin('https://jobs.example.com', { allowedOrigins: ['https://jobs.example.com'] }))
      .toBe('https://jobs.example.com')
    expect(() => normalizeReactiveResumeOrigin('http://169.254.169.254', { allowLoopbackHttp: true })).toThrow()
    expect(() => normalizeReactiveResumeOrigin('https://rxresu.me/api/openapi', {})).toThrow()
    expect(() => normalizeReactiveResumeOrigin('https://user:pw@rxresu.me', {})).toThrow()
    expect(normalizeReactiveResumeOrigin('http://localhost:3000', { allowLoopbackHttp: true }))
      .toBe('http://localhost:3000')
    expect(() => normalizeReactiveResumeOrigin('http://localhost:3000', {})).toThrow()
  })

  it('validates rr_ API key shape without echoing it back on error', () => {
    expect(validateReactiveResumeApiKey('rr_abc12345xyz')).toBe('rr_abc12345xyz')
    expect(() => validateReactiveResumeApiKey('not-a-key')).toThrow(/rr_/)
    expect(() => validateReactiveResumeApiKey('')).toThrow()
  })

  it('lists, fetches and patches resumes through the documented openapi surface', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(json([{ id: 'res-1', name: 'Main', slug: 'main', tags: ['a'], isPublic: false, updatedAt: '2027-01-01T00:00:00Z' }]))
      .mockResolvedValueOnce(json({ id: 'res-1', name: 'Main', updatedAt: '2027-01-01T00:00:00Z', data: resumeData }))
      .mockResolvedValueOnce(json({ id: 'res-1', name: 'Renamed', updatedAt: '2027-01-02T00:00:00Z', data: resumeData }))
    const client = createReactiveResumeClient({ origin: 'https://rxresu.me', apiKey: 'rr_synthetic', fetchImpl })

    expect(await client.listResumes()).toEqual([expect.objectContaining({ id: 'res-1', name: 'Main' })])
    expect(fetchImpl.mock.calls[0][0]).toBe('https://rxresu.me/api/openapi/resumes')
    expect(fetchImpl.mock.calls[0][1].headers['x-api-key']).toBe('rr_synthetic')

    const resume = await client.getResume('res-1')
    expect(resume.data).toEqual(resumeData)
    expect(previewReactiveResume(resume).text).toContain('Senior Engineer')

    const patched = await client.patchBasics('res-1', {
      name: 'Renamed', expectedUpdatedAt: '2027-01-01T00:00:00Z',
    })
    expect(patched).toMatchObject({ id: 'res-1', name: 'Renamed' })
    const patchBody = JSON.parse(fetchImpl.mock.calls[2][1].body)
    expect(fetchImpl.mock.calls[2][1].method).toBe('PATCH')
    expect(patchBody).toEqual({
      operations: [{ op: 'replace', path: '/basics/name', value: 'Renamed' }],
      expectedUpdatedAt: '2027-01-01T00:00:00Z',
    })
  })

  it('maps auth failures to a re-link error without provider diagnostics', async () => {
    const client = createReactiveResumeClient({
      origin: 'https://rxresu.me', apiKey: 'rr_bad',
      fetchImpl: vi.fn(async () => json({ message: 'private detail' }, 401)),
    })
    await expect(client.listResumes()).rejects.toMatchObject({ status: 401 })
    await expect(client.listResumes()).rejects.not.toThrow(/private detail/)
  })
})
