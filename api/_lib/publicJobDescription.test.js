import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { fetchWithTimeoutMock } = vi.hoisted(() => ({ fetchWithTimeoutMock: vi.fn() }))
vi.mock('./http.js', async importOriginal => {
  const actual = await importOriginal()
  return { ...actual, fetchWithTimeout: fetchWithTimeoutMock }
})

import { publicJobDescription } from './publicJobDescription.js'
import { registerApiRoutes } from './apiRoutes.js'
import jobsHandler from '../jobs.js'

const postingUrl = 'https://boards.greenhouse.io/acme/jobs/4711'
const atsResponse = () => ({
  ok: true,
  json: async () => ({ name: 'Acme', jobs: [{
    id: 4711, title: 'Platform Engineer', content: '<p>Build reliable systems.</p>',
  }] }),
})

beforeEach(() => fetchWithTimeoutMock.mockReset())

describe('public job description API', () => {
  it('uses the bounded server transport and returns the canonical preview input', async () => {
    fetchWithTimeoutMock.mockImplementation(atsResponse)
    const signal = new AbortController().signal
    const result = await publicJobDescription({ url: postingUrl, signal })

    expect(fetchWithTimeoutMock).toHaveBeenCalledWith(
      'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true',
      expect.objectContaining({ signal }), 10000,
    )
    expect(result).toMatchObject({
      provider: 'publicjob', sourceId: postingUrl,
      text: expect.stringContaining('Build reliable systems.'),
    })
  })

  it.each(['', 'https://example.com/job'])('rejects an unsafe or missing URL %s without fetching', async url => {
    await expect(publicJobDescription({ url })).rejects.toMatchObject({ status: 400 })
    expect(fetchWithTimeoutMock).not.toHaveBeenCalled()
  })

  it('uses lightweight auth without consuming or releasing an LLM reservation', async () => {
    fetchWithTimeoutMock.mockImplementation(atsResponse)
    const app = { get: vi.fn(), post: vi.fn(), use: vi.fn() }
    const consume = vi.fn(), release = vi.fn(), fullAuth = vi.fn()
    const lightAuth = vi.fn((_req, _res, next) => next())
    registerApiRoutes(app, { auth: [fullAuth], authLight: [lightAuth], onLlm: consume, onLlmFailure: release })
    const call = app.post.mock.calls.find(([path]) => path === '/api/public-job-description')
    const [, guard, handler] = call
    const req = { body: { url: postingUrl } }
    const res = Object.assign(new EventEmitter(), {
      destroyed: false, writableEnded: false,
      status: vi.fn().mockReturnThis(), json: vi.fn(), setHeader: vi.fn(),
    })

    await guard(req, res, () => handler(req, res))

    expect(lightAuth).toHaveBeenCalledOnce()
    expect(fullAuth).not.toHaveBeenCalled()
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ provider: 'publicjob' }))
    expect(consume).not.toHaveBeenCalled()
    expect(release).not.toHaveBeenCalled()
  })

  it('reuses the existing Vercel jobs function for the public URL rewrite', async () => {
    const config = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))
    expect(config.rewrites).toContainEqual({
      source: '/api/public-job-description', destination: '/api/jobs?route=public-job-description',
    })
    fetchWithTimeoutMock.mockImplementation(atsResponse)
    const req = {
      method: 'POST', url: '/api/jobs?route=public-job-description',
      query: { route: 'public-job-description' }, body: { url: postingUrl }, headers: {},
    }
    const res = Object.assign(new EventEmitter(), {
      destroyed: false,
      status: vi.fn().mockReturnThis(), json: vi.fn(), setHeader: vi.fn(),
    })

    await jobsHandler(req, res)

    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ provider: 'publicjob' }))
  })
})
