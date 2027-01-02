// Per-account Reactive Resume connector (hosted backend only).
//
// The user creates a read-only (or read/write) API key in Reactive Resume
// Settings → Developer and pastes it here. It is encrypted with the server's
// JWT secret (AES-256-GCM) before it touches durable storage, is sent only
// to the user's chosen instance origin, and is never returned by any route.
// Instance origins are restricted to an operator allowlist (plus the public
// rxresu.me default) so the connector cannot be used as an SSRF oracle
// against the deployment's internal network; loopback http is allowed only
// in non-hosted local mode for self-host development.
//
// API shape (verified against current public docs, 2027-01-01):
//   GET    {origin}/api/openapi/resumes            -> [{id,name,slug,tags,...}]
//   GET    {origin}/api/openapi/resumes/{id}       -> {id,name,data,...}
//   POST   {origin}/api/openapi/resumes            -> new resume id (string)
//   PATCH  {origin}/api/openapi/resumes/{id}       -> JSON Patch {operations,expectedUpdatedAt}
//   Header: x-api-key
// Career-text import reuses shared/reactiveResumeImport.js — the same parser
// as local desktop/mobile file import. Nothing is saved to the MockMate
// profile until the user confirms with the resume's current updatedAt.
import crypto from 'crypto'
import { parseReactiveResumeJSON } from '../../../shared/reactiveResumeImport.js'
import { readBoundedJSON, fetchWithDeadline, cancelResponse } from '../../../shared/transport/httpCore.js'

export const REACTIVE_RESUME_PROVIDER = 'reactive-resume'
const DEFAULT_ORIGIN = 'https://rxresu.me'
const MAX_BODY_BYTES = 2 * 1024 * 1024
const KEY_RE = /^rr_[A-Za-z0-9_-]{8,400}$/
const RESUME_ID_RE = /^[A-Za-z0-9_-]{1,120}$/

const failure = (status, message) => Object.assign(new Error(message), { status })

export function encryptionKey(secret) {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw failure(503, 'Connector credential encryption is not configured.')
  }
  return crypto.createHash('sha256').update(secret).digest()
}

export function encryptConnectorKey(secret, plaintext) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(secret), iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join('.')
}

export function decryptConnectorKey(secret, payload) {
  const parts = String(payload || '').split('.')
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Unsupported connector credential format.')
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(secret),
    Buffer.from(parts[1], 'base64url'))
  decipher.setAuthTag(Buffer.from(parts[2], 'base64url'))
  return Buffer.concat([
    decipher.update(Buffer.from(parts[3], 'base64url')),
    decipher.final(),
  ]).toString('utf8')
}

/** Validate a user-chosen instance origin against the operator allowlist. */
export function normalizeReactiveResumeOrigin(value, { allowedOrigins = [], allowLoopbackHttp = false } = {}) {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_ORIGIN
  let url
  try { url = new URL(raw) } catch { throw failure(400, 'Enter a valid Reactive Resume instance address.') }
  if (url.username || url.password || url.search || url.hash) {
    throw failure(400, 'Enter a valid Reactive Resume instance address.')
  }
  const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(url.hostname)
  if (url.protocol === 'http:' && allowLoopbackHttp && isLoopback) {
    url.pathname = '/'
    return url.origin
  }
  if (url.protocol !== 'https:' || url.port || (url.pathname !== '/' && url.pathname !== '')) {
    throw failure(400, 'The instance address must be an https origin without a path.')
  }
  const origin = url.origin
  const allowed = new Set([DEFAULT_ORIGIN, ...allowedOrigins.map(entry => String(entry).trim()).filter(Boolean)])
  if (!allowed.has(origin)) {
    throw failure(400, 'This instance address is not enabled by the server operator.')
  }
  return origin
}

export function validateReactiveResumeApiKey(value) {
  if (typeof value !== 'string' || !KEY_RE.test(value.trim())) {
    throw failure(400, 'Enter a Reactive Resume API key from Settings → Developer (starts with rr_).')
  }
  return value.trim()
}

const resumeMeta = row => (row && typeof row === 'object' && typeof row.id === 'string'
  && typeof row.name === 'string'
  ? {
      id: row.id.slice(0, 120),
      name: row.name.slice(0, 200),
      slug: typeof row.slug === 'string' ? row.slug.slice(0, 200) : '',
      tags: Array.isArray(row.tags) ? row.tags.filter(tag => typeof tag === 'string').slice(0, 20) : [],
      isPublic: row.isPublic === true,
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : null,
    }
  : null)

export function createReactiveResumeClient({ origin, apiKey, fetchImpl } = {}) {
  if (typeof apiKey !== 'string' || !apiKey) throw failure(503, 'Reactive Resume connector is not linked.')
  const base = `${origin}/api/openapi/resumes`
  const headers = { 'x-api-key': apiKey }

  async function request(path, options = {}) {
    let response
    try {
      response = await fetchWithDeadline(base + path, {
        ...options, timeoutMs: 15_000, fetchImpl,
        headers: { ...headers, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
      })
      if (response.status === 401 || response.status === 403) {
        throw failure(401, 'Reactive Resume rejected the API key. Re-link with a current key.')
      }
      if (!response.ok) throw failure(502, 'Reactive Resume request failed. Try again later.')
      return await readBoundedJSON(response, MAX_BODY_BYTES)
    } catch (error) {
      if (error?.status) throw error
      if (error?.code === 'response_too_large') throw failure(502, 'Reactive Resume response was too large.')
      throw failure(502, 'Reactive Resume is unreachable. Check the instance address and try again.')
    } finally {
      await cancelResponse(response)
    }
  }
  const idPath = id => {
    if (typeof id !== 'string' || !RESUME_ID_RE.test(id)) throw failure(400, 'Invalid resume identifier.')
    return `/${encodeURIComponent(id)}`
  }

  return {
    async listResumes() {
      const data = await request('')
      if (!Array.isArray(data)) throw failure(502, 'Unexpected Reactive Resume response.')
      return data.map(resumeMeta).filter(Boolean).slice(0, 100)
    },
    async getResume(id) {
      const data = await request(idPath(id))
      const meta = resumeMeta(data)
      if (!meta || !data?.data || typeof data.data !== 'object') {
        throw failure(502, 'Unexpected Reactive Resume response.')
      }
      return { ...meta, data: data.data }
    },
    async createResume(name) {
      const cleanName = typeof name === 'string' ? name.trim().slice(0, 200) : ''
      if (!cleanName) throw failure(400, 'Enter a name for the new resume.')
      const created = await request('', {
        method: 'POST',
        body: JSON.stringify({ name: cleanName, tags: ['mockmate'] }),
      })
      if (typeof created !== 'string' || !RESUME_ID_RE.test(created)) {
        throw failure(502, 'Reactive Resume did not return a resume id.')
      }
      return created
    },
    // JSON Patch (RFC 6902) with expectedUpdatedAt optimistic concurrency.
    async patchBasics(id, { name, headline, expectedUpdatedAt } = {}) {
      const operations = []
      if (name !== undefined) operations.push({ op: 'replace', path: '/basics/name', value: String(name).slice(0, 200) })
      if (headline !== undefined) operations.push({ op: 'replace', path: '/basics/headline', value: String(headline).slice(0, 200) })
      if (!operations.length) throw failure(400, 'Nothing to update.')
      if (typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt) {
        throw failure(400, 'Refresh the resume before updating it.')
      }
      let data
      try {
        data = await request(idPath(id), {
          method: 'PATCH',
          body: JSON.stringify({ operations, expectedUpdatedAt }),
        })
      } catch (error) {
        if (error?.status === 401) throw error
        throw failure(409, 'Reactive Resume changed since it was loaded. Refresh before updating.')
      }
      const meta = resumeMeta(data)
      if (!meta) throw failure(502, 'Unexpected Reactive Resume response.')
      return meta
    },
  }
}

/** Parse a fetched resume through the canonical career-text parser. */
export function previewReactiveResume(resume) {
  const { text } = parseReactiveResumeJSON(JSON.stringify({ data: resume.data }))
  return {
    resumeId: resume.id, name: resume.name, updatedAt: resume.updatedAt, text,
  }
}
