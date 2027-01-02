import { beforeEach, describe, expect, it, vi } from 'vitest'
const fixture = vi.hoisted(() => ({ fetch: vi.fn(), scope: 'fixture-a', managed: true }))
vi.mock('./accountScope.js', () => ({ activeAccountScope: () => fixture.scope }))
vi.mock('./aiMode.js', () => ({ isManaged: () => fixture.managed }))
vi.mock('./apiClient.js', () => ({ apiFetch: fixture.fetch }))
import {
  agentCallAvailability, connectAgentCallVoice, endAgentCallPractice,
  startAgentCallPractice,
} from './agentCallClient.js'

const json = value => new Response(JSON.stringify(value))
beforeEach(() => { fixture.fetch.mockReset(); fixture.scope = 'fixture-a'; fixture.managed = true })

describe('account-scoped AgentCall client', () => {
  it('never calls the endpoint in guest or BYOK mode', async () => {
    fixture.managed = false
    expect(await agentCallAvailability('fixture-a')).toEqual({ available: false, practices: [] })
    await expect(startAgentCallPractice('fixture-a', {})).rejects.toThrow(/unavailable/)
    expect(fixture.fetch).not.toHaveBeenCalled()
  })

  it('starts a practice with only consent fields and meeting URL', async () => {
    fixture.fetch.mockResolvedValueOnce(json({ practiceId: 'practice-a', status: 'bot_joining' }))
    const input = {
      purpose: 'mock-interview', participantConsent: true, providerDisclosure: true,
      meetingUrl: 'https://meet.google.com/abc-defg-hij',
    }
    expect(await startAgentCallPractice('fixture-a', input)).toEqual({ practiceId: 'practice-a', status: 'bot_joining' })
    expect(fixture.fetch.mock.calls[0][0]).toBe('/api/partners/agentcall/practices')
    expect(JSON.parse(fixture.fetch.mock.calls[0][1].body)).toEqual(input)
  })

  it('reads availability practices and fences late results after account change', async () => {
    fixture.fetch.mockResolvedValueOnce(json({ available: true, practices: [{ practiceId: 'practice-a', state: 'active' }] }))
    expect(await agentCallAvailability('fixture-a')).toEqual({
      available: true, practices: [{ practiceId: 'practice-a', state: 'active' }],
    })
    fixture.fetch.mockImplementationOnce(async () => {
      fixture.scope = 'fixture-b'
      return json({ practiceId: 'practice-a', status: 'ended' })
    })
    await expect(endAgentCallPractice('fixture-a', 'practice-a')).rejects.toThrow(/cancelled|unavailable/)
  })

  it('connects voice with reviewed speaker roles only', async () => {
    fixture.fetch.mockResolvedValueOnce(json({ status: 'bot_ready' }))
    await connectAgentCallVoice('fixture-a', 'practice-a', [
      { speakerId: 'cand', role: 'candidate' }, { speakerId: 'bot', role: 'interviewer' },
    ])
    const [url, options] = fixture.fetch.mock.calls[0]
    expect(url).toBe('/api/partners/agentcall/practices/practice-a/voice/connect')
    expect(JSON.parse(options.body)).toEqual({
      speakerRoles: [{ speakerId: 'cand', role: 'candidate' }, { speakerId: 'bot', role: 'interviewer' }],
    })
  })
})
