import { beforeEach, describe, expect, it, vi } from 'vitest'
const fixture = vi.hoisted(() => ({
  available: vi.fn(), search: vi.fn(), scope: 'fixture-a',
  cursor: 0, states: [], effects: [],
}))
vi.mock('react', async importOriginal => (await import('./testHookHarness.js')).createReactHookMock(fixture)(importOriginal))
vi.mock('./lib/accountScope', () => ({ activeAccountScope: () => fixture.scope }))
vi.mock('./lib/aiMode', () => ({ isManaged: () => true }))
vi.mock('./lib/sproutsJobsClient', () => ({ requestSproutsPilot: fixture.search, sproutsPilotAvailability: fixture.available }))
vi.mock('./lib/secondaryUi', () => ({ S: { panel: {}, note: {}, lbl: {}, input: {}, btnSecondary: {}, btnGhost: {} } }))
vi.mock('./auth/tokens', () => ({ T: { text1: '#fff', text2: '#ddd', text3: '#999' } }))
import { findButton, findNode } from './testHookHarness.js'
import Pilot from './SproutsJobsPilot.jsx'

const find = findNode
const button = findButton
function render() {
  fixture.cursor = 0
  const tree = Pilot({ scope: 'fixture-a' })
  for (const effect of fixture.effects.splice(0)) effect()
  return tree
}

beforeEach(() => {
  fixture.states = []; fixture.effects = []; fixture.cursor = 0; fixture.scope = 'fixture-a'
  fixture.available.mockReset().mockResolvedValue(false)
  fixture.search.mockReset()
})

describe('Sprouts Jobs pilot opt-in UI', () => {
  it('renders no paid action or input when account capability is unavailable', async () => {
    render(); await Promise.resolve()
    const tree = render()
    expect(find(tree, node => node.props.id === 'sprouts-public-role')).toBeNull()
    expect(button(tree, 'Check indexed openings')).toBeNull()
    expect(fixture.search).not.toHaveBeenCalled()
  })
  it('requires title and fresh explicit consent, sends only user input and clears consent after search', async () => {
    fixture.available.mockResolvedValue(true)
    fixture.search.mockResolvedValue({ provider: 'sproutsdata', resultCount: 1, hasMore: false })
    render(); await Promise.resolve()
    let tree = render()
    expect(button(tree, 'Check indexed openings').props.disabled).toBe(true)
    find(tree, node => node.props.id === 'sprouts-public-role').props.onChange({ target: { value: 'Software Engineer' } })
    tree = render()
    expect(button(tree, 'Check indexed openings').props.disabled).toBe(true)
    find(tree, node => node.type === 'input' && node.props.type === 'checkbox').props.onChange({ target: { checked: true } })
    tree = render()
    expect(button(tree, 'Check indexed openings').props.disabled).toBe(false)
    await button(tree, 'Check indexed openings').props.onClick()
    expect(fixture.search).toHaveBeenCalledWith({ publicRole: 'Software Engineer', consent: true }, 'fixture-a', expect.any(AbortSignal))
    tree = render()
    expect(button(tree, 'Check indexed openings').props.disabled).toBe(true)
    fixture.scope = 'fixture-b'
    tree = render()
    expect(button(tree, 'Check indexed openings')).toBeNull()
  })
})
