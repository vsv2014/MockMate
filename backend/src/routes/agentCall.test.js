import { describe, expect, it, vi } from 'vitest'
import express from 'express'
import { createTestServer } from '../test-utils/createTestServer.js'
import { registerAgentCallRoutes, AGENTCALL_PATH } from './agentCall.js'

const auth = (req, res, next) => {
  req.userId = req.get('X-Test-Account')
  if (req.userId) next()
  else res.status(401).json({ error: 'Authentication required.' })
}
const headers = account => ({ 'Content-Type': 'application/json', 'X-Test-Account': account })

function rig(overrides = {}) {
  const ledger = {
    listForOwner: vi.fn(async () => [{
      practiceId: 'practice-alpha-1', state: 'active', callId: 'call-a', createdAt: '2027-01-01',
    }]),
    getOwned: vi.fn(async ({ ownerId, practiceId }) => (
      ownerId === 'owner-a' && practiceId === 'practice-alpha-1'
        ? { ownerId, practiceId, state: 'active', callId: 'call-a' } : null)),
    authorizeDispatch: vi.fn(async () => true),
  }
  const pilot = {
    start: vi.fn(async () => ({ practiceId: 'practice-alpha-1', status: 'bot_joining' })),
    status: vi.fn(async () => ({ practiceId: 'practice-alpha-1', status: 'bot_ready' })),
    end: vi.fn(async () => ({ practiceId: 'practice-alpha-1', status: 'ended', providerEndConfirmed: true })),
  }
  const voice = {
    connect: vi.fn(async () => {}),
    speak: vi.fn(async () => {}),
    status: vi.fn(() => ({ status: 'bot_ready', speech: 'idle', turnCount: 0, reviewRequired: false })),
    reviewTranscript: vi.fn(() => ({ transcript: [], providerCompletenessVerified: false, reviewRequired: false })),
    feedbackDraft: vi.fn(() => ({ config: {}, transcript: [], profile: {} })),
    disconnect: vi.fn(),
  }
  const createVoiceSession = vi.fn(() => voice)
  const router = express.Router()
  registerAgentCallRoutes(router, { requireAuth: auth, pilot, ledger, createVoiceSession, ...overrides })
  return { server: createTestServer('/', router), pilot, ledger, voice, createVoiceSession }
}

describe('AgentCall hosted routes', () => {
  it('requires auth and fails closed with a fixed message when the pilot is disabled', async () => {
    const disabled = rig({ pilot: null, createVoiceSession: null })
    await disabled.server(async base => {
      const anon = await fetch(`${base}${AGENTCALL_PATH}`, { headers: { 'Content-Type': 'application/json' } })
      expect(anon.status).toBe(401)
      await anon.json()
      const res = await fetch(`${base}${AGENTCALL_PATH}`, {
        method: 'POST', headers: headers('owner-a'),
        body: JSON.stringify({ meetingUrl: 'https://meet.google.com/abc-defg-hij' }),
      })
      expect(res.status).toBe(503)
      expect(JSON.stringify(await res.json())).not.toContain('meet.google')
    })
  })

  it('binds start/status/end to the JWT account and rejects non-consented starts', async () => {
    const { server, pilot } = rig()
    await server(async base => {
      const bad = await fetch(`${base}${AGENTCALL_PATH}`, {
        method: 'POST', headers: headers('owner-a'),
        body: JSON.stringify({ practiceId: 'practice-alpha-1', purpose: 'mock-interview', participantConsent: true }),
      })
      expect(bad.status).toBe(400)
      await bad.json()
      expect(pilot.start).not.toHaveBeenCalled()

      const started = await fetch(`${base}${AGENTCALL_PATH}`, {
        method: 'POST', headers: headers('owner-a'),
        body: JSON.stringify({
          practiceId: 'practice-alpha-1', purpose: 'mock-interview', participantConsent: true,
          providerDisclosure: true, meetingUrl: 'https://meet.google.com/abc-defg-hij',
          resume: 'must not be forwarded',
        }),
      })
      expect(started.status).toBe(201)
      expect(pilot.start).toHaveBeenCalledWith('owner-a', 'practice-alpha-1', {
        purpose: 'mock-interview', participantConsent: true, providerDisclosure: true,
        meetingUrl: 'https://meet.google.com/abc-defg-hij',
      })

      const status = await fetch(`${base}${AGENTCALL_PATH}/practice-alpha-1`, { headers: headers('owner-a') })
      expect(await status.json()).toEqual({ practiceId: 'practice-alpha-1', status: 'bot_ready' })
      expect(pilot.status).toHaveBeenCalledWith('owner-a', 'practice-alpha-1')
      expect(status.headers.get('cache-control')).toBe('no-store')

      const ended = await fetch(`${base}${AGENTCALL_PATH}/practice-alpha-1`, { method: 'DELETE', headers: headers('owner-a') })
      expect(ended.status).toBe(200)
      await ended.json()
    })
  })

  it('connects voice only for an owned active call and fences other accounts', async () => {
    const { server, voice, createVoiceSession } = rig()
    await server(async base => {
      const foreign = await fetch(`${base}${AGENTCALL_PATH}/practice-alpha-1/voice/connect`, {
        method: 'POST', headers: headers('owner-b'),
        body: JSON.stringify({ speakerRoles: [{ speakerId: 's1', role: 'candidate' }] }),
      })
      expect(foreign.status).toBe(404)
      await foreign.json()
      expect(createVoiceSession).not.toHaveBeenCalled()

      const connected = await fetch(`${base}${AGENTCALL_PATH}/practice-alpha-1/voice/connect`, {
        method: 'POST', headers: headers('owner-a'),
        body: JSON.stringify({ speakerRoles: [
          { speakerId: 'cand', role: 'candidate' }, { speakerId: 'bot', role: 'interviewer' },
        ] }),
      })
      expect(connected.status).toBe(200)
      expect(await connected.json()).toMatchObject({ status: 'bot_ready' })
      expect(voice.connect).toHaveBeenCalledWith('owner-a')

      const spoken = await fetch(`${base}${AGENTCALL_PATH}/practice-alpha-1/voice/speak`, {
        method: 'POST', headers: headers('owner-a'), body: JSON.stringify({ text: 'Tell me about yourself.' }),
      })
      expect(spoken.status).toBe(200)
      await spoken.json()
      expect(voice.speak).toHaveBeenCalledWith('owner-a', 'Tell me about yourself.')

      const draft = await fetch(`${base}${AGENTCALL_PATH}/practice-alpha-1/voice/feedback-draft`, {
        method: 'POST', headers: headers('owner-a'), body: JSON.stringify({ reviewed: true }),
      })
      expect(draft.status).toBe(200)
      await draft.json()
      expect(voice.feedbackDraft).toHaveBeenCalledWith('owner-a', { reviewed: true })
    })
  })
})
