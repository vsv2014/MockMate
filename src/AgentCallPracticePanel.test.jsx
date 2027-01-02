import { beforeEach, describe, expect, it, vi } from 'vitest'
const fixture = vi.hoisted(() => ({
  client: {
    agentCallAvailability: vi.fn(), agentCallFeedbackDraft: vi.fn(),
    agentCallReviewTranscript: vi.fn(), agentCallStatus: vi.fn(),
    connectAgentCallVoice: vi.fn(), endAgentCallPractice: vi.fn(),
    speakAgentCall: vi.fn(), startAgentCallPractice: vi.fn(),
  },
  scope: 'fixture-a', cursor: 0, states: [], effects: [],
}))
vi.mock('react', async importOriginal => (await import('./testHookHarness.js')).createReactHookMock(fixture)(importOriginal))
vi.mock('./lib/accountScope', () => ({ activeAccountScope: () => fixture.scope }))
vi.mock('./lib/aiMode', () => ({ isManaged: () => true }))
vi.mock('./lib/agentCallClient', () => fixture.client)
vi.mock('./lib/clipboard', () => ({ downloadTextFile: vi.fn() }))
vi.mock('./lib/secondaryUi', () => ({ S: { panel: {}, note: {}, lbl: {}, input: {}, btnSecondary: {}, btnGhost: {} } }))
vi.mock('./auth/tokens', () => ({ T: { text1: '#fff', text2: '#ddd', text3: '#999' } }))
import { collectCheckboxes, findButton, findNode } from './testHookHarness.js'
import Panel from './AgentCallPracticePanel.jsx'

const find = findNode
const button = findButton
const checkboxes = collectCheckboxes
function render() {
  fixture.cursor = 0
  const tree = Panel({ scope: 'fixture-a' })
  for (const effect of fixture.effects.splice(0)) effect()
  return tree
}

beforeEach(() => {
  fixture.states = []; fixture.effects = []; fixture.cursor = 0; fixture.scope = 'fixture-a'
  for (const fn of Object.values(fixture.client)) fn.mockReset()
  fixture.client.agentCallAvailability.mockResolvedValue({ available: false, practices: [] })
})

describe('AgentCall Duo lobby panel', () => {
  it('shows no meeting controls when the pilot is unavailable for the account', async () => {
    render(); await Promise.resolve()
    const tree = render()
    expect(find(tree, node => node.props.id === 'agentcall-meeting-url')).toBeNull()
    expect(button(tree, 'Start practice call')).toBeNull()
  })

  it('requires consents before start, then shows call controls without sending profile data', async () => {
    fixture.client.agentCallAvailability.mockResolvedValue({ available: true, practices: [] })
    fixture.client.startAgentCallPractice.mockResolvedValue({ practiceId: 'practice-a', status: 'bot_joining' })
    render(); await Promise.resolve()
    let tree = render()
    expect(button(tree, 'Start practice call').props.disabled).toBe(true)
    find(tree, node => node.props.id === 'agentcall-meeting-url')
      .props.onChange({ target: { value: 'https://meet.google.com/abc-defg-hij' } })
    tree = render()
    expect(button(tree, 'Start practice call').props.disabled).toBe(true)
    for (const box of checkboxes(tree).slice(0, 2)) box.props.onChange({ target: { checked: true } })
    tree = render()
    expect(button(tree, 'Start practice call').props.disabled).toBe(false)
    await button(tree, 'Start practice call').props.onClick()
    expect(fixture.client.startAgentCallPractice).toHaveBeenCalledWith('fixture-a', {
      purpose: 'mock-interview', participantConsent: true, providerDisclosure: true,
      meetingUrl: 'https://meet.google.com/abc-defg-hij',
    }, expect.any(AbortSignal))
    tree = render()
    expect(button(tree, 'End call')).not.toBeNull()
    expect(button(tree, 'Connect voice + transcript')).not.toBeNull()
  })
})
