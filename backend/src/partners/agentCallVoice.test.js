import { describe, expect, it, vi } from 'vitest'
import { createAgentCallVoiceSession } from './agentCallVoice.js'

const ownerId = 'fixture-owner'
const callId = 'call-fixture'
const binding = {
  ownerId, callId, purpose: 'mock-interview', participantConsent: true, providerDisclosure: true,
  speakerRoles: [{ speakerId: 'p-candidate', role: 'candidate' }, { speakerId: 'p-coach', role: 'interviewer' }],
}

function rig(overrides = {}, session = binding) {
  const socket = new EventTarget()
  socket.readyState = 1
  socket.send = vi.fn()
  socket.close = vi.fn()
  const createSocket = vi.fn(() => socket)
  const authorizeDispatch = vi.fn(async () => true)
  let current = true
  const options = {
    enabled: true, authorized: true, apiKey: 'synthetic-test-key',
    createSocket, authorizeDispatch, isCurrent: () => current, ...overrides,
  }
  const bridge = createAgentCallVoiceSession(session, options)
  const event = value => socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) }))
  return { bridge, socket, event, createSocket, authorizeDispatch, revoke: () => { current = false } }
}
function snapshot(event, extra = {}) {
  event({ event: 'call.state', call_id: callId, mode: 'audio', voice_strategy: 'direct', status: 'bot_ready', ...extra })
}
const final = (speakerId, text, time = '2027-01-01T10:00:00Z') => ({
  event: 'transcript.final', speaker: { id: speakerId, name: 'Ignored provider display name' }, text, timestamp: time,
})

describe('consented AgentCall direct-mode voice bridge (synthetic socket only)', () => {
  it('is off by default, requires explicit consent and current durable ownership, and denies unapproved spend before socket creation', async () => {
    expect(() => rig({ enabled: false })).toThrow(/disabled/i)
    expect(() => rig({}, { ...binding, participantConsent: false })).toThrow(/consent/i)
    expect(() => rig({ isCurrent: undefined })).toThrow(/ownership/i)
    expect(() => rig({ authorizeDispatch: undefined })).toThrow(/accounting/i)
    const r = rig({ authorizeDispatch: vi.fn(async () => false) })
    await expect(r.bridge.connect('other-account')).rejects.toThrow(/ownership/i)
    await expect(r.bridge.connect(ownerId)).rejects.toThrow(/accounting/i)
    expect(r.createSocket).not.toHaveBeenCalled()
  })

  it('uses the documented fixed TLS socket, verifies direct audio state and speaks only after a fresh dispatch approval', async () => {
    const r = rig()
    await r.bridge.connect(ownerId)
    const url = new URL(r.createSocket.mock.calls[0][0])
    expect(url.origin).toBe('wss://api.agentcall.dev')
    expect(url.pathname).toBe('/v1/calls/call-fixture/ws')
    expect(url.searchParams.get('api_key')).toBe('synthetic-test-key')
    await expect(r.bridge.speak(ownerId, 'A question?')).rejects.toThrow(/ready/i)
    snapshot(r.event, { call_id: 'call-foreign' })
    await expect(r.bridge.speak(ownerId, 'A question?')).rejects.toThrow(/ready/i)
    snapshot(r.event)
    await r.bridge.speak(ownerId, 'A question?')
    expect(r.authorizeDispatch.mock.calls.map(([x]) => x.operation)).toEqual(['connect', 'tts.speak'])
    expect(r.authorizeDispatch.mock.calls[1][0]).toMatchObject({ speechChars: 11 })
    expect(r.authorizeDispatch.mock.calls[1][0]).not.toHaveProperty('text')
    expect(r.socket.send).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ type: 'tts.speak', text: 'A question?' }))
    expect(r.bridge.status(ownerId).speech).toBe('queued')
    await expect(r.bridge.speak(ownerId, 'Do not duplicate')).rejects.toThrow(/speech/i)
    r.event({ event: 'tts.started', destination: 'meeting' })
    r.event({ event: 'tts.done', destination: 'meeting' })
    expect(r.bridge.status(ownerId).speech).toBe('done')
  })

  it('converts finalized speaker-mapped turns to the canonical feedback contract; partial, duplicate and cross-call frames never count', async () => {
    const r = rig()
    await r.bridge.connect(ownerId)
    snapshot(r.event)
    const question = final('p-coach', 'What would you test?')
    r.event({ ...question, event: 'transcript.partial' })
    r.event({ ...question, call_id: 'call-foreign' })
    r.event({ ...question, role: 'candidate' })
    r.event(question)
    r.event(final('p-candidate', 'I would test retries.', '2027-01-01T10:00:01Z'))
    expect(r.bridge.status(ownerId).turnCount).toBe(2)
    expect(() => r.bridge.feedbackDraft(ownerId)).toThrow(/confirmed.*end/i)
    r.event({ event: 'call.ended', call_id: callId, reason: 'ended' })
    expect(r.bridge.reviewTranscript(ownerId).providerCompletenessVerified).toBe(false)
    expect(() => r.bridge.feedbackDraft(ownerId)).toThrow(/review/i)
    const draft = r.bridge.feedbackDraft(ownerId, { reviewed: true })
    expect(draft.config).toMatchObject({ roundLabel: 'Duo external practice' })
    expect(draft.transcript).toEqual([
      expect.objectContaining({ role: 'interviewer', text: 'What would you test?' }),
      expect.objectContaining({ role: 'candidate', text: 'I would test retries.' }),
    ])
    expect(JSON.stringify(draft)).not.toMatch(/p-candidate|p-coach|synthetic-test-key|call-fixture|Ignored provider/)
  })

  it('does not infer unknown speakers or certify a partial feed, and closes without claiming remote end when ownership expires', async () => {
    const r = rig()
    await r.bridge.connect(ownerId)
    snapshot(r.event)
    r.event(final('unknown-speaker', 'Unmapped text'))
    r.event(final('p-coach', 'Question'))
    r.event(final('p-candidate', 'Answer'))
    r.event({ event: 'call.ended', call_id: callId, reason: 'ended' })
    expect(() => r.bridge.feedbackDraft(ownerId, { reviewed: true })).toThrow(/review/i)
    const revoked = rig()
    await revoked.bridge.connect(ownerId)
    snapshot(revoked.event)
    revoked.revoke()
    revoked.event(final('p-candidate', 'Must not be appended'))
    expect(revoked.socket.close).toHaveBeenCalledTimes(1)
    expect(() => revoked.bridge.status(ownerId)).toThrow(/ownership/i)
  })

  it('fences cancellation during asynchronous dispatch and never exposes socket diagnostics', async () => {
    const pending = Promise.withResolvers()
    const r = rig({ authorizeDispatch: vi.fn(async ({ operation }) => operation === 'connect' || pending.promise) })
    await r.bridge.connect(ownerId)
    snapshot(r.event)
    const result = r.bridge.speak(ownerId, 'A question?')
    r.revoke()
    pending.resolve(true)
    await expect(result).rejects.toThrow(/ownership/i)
    expect(r.socket.send).not.toHaveBeenCalled()
    const boom = rig({ createSocket: () => { throw new Error('secret from websocket URL') } })
    await expect(boom.bridge.connect(ownerId)).rejects.not.toThrow(/secret|URL/)
  })
})
