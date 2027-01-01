import { beforeEach, describe, expect, it, vi } from 'vitest'
const fixture = vi.hoisted(() => ({
  available: vi.fn(), search: vi.fn(), scope: 'fixture-a',
  cursor: 0, states: [], effects: [],
}))
vi.mock('react', async importOriginal => {
  const actual = await importOriginal()
  function slot(initial) {
    const i = fixture.cursor++
    if (!Object.hasOwn(fixture.states, i)) fixture.states[i] = initial()
    return i
  }
  return {
    ...actual,
    useState(initial) {
      const i = slot(() => typeof initial === 'function' ? initial() : initial)
      return [fixture.states[i], next => { fixture.states[i] = typeof next === 'function' ? next(fixture.states[i]) : next }]
    },
    useRef(initial) { return fixture.states[slot(() => ({ current: initial }))] },
    useEffect(effect) {
      const i = slot(() => false)
      if (!fixture.states[i]) { fixture.states[i] = true; fixture.effects.push(effect) }
    },
  }
})
vi.mock('./lib/accountScope', () => ({ activeAccountScope: () => fixture.scope }))
vi.mock('./lib/aiMode', () => ({ isManaged: () => true }))
vi.mock('./lib/sproutsJobsClient', () => ({ requestSproutsPilot: fixture.search, sproutsPilotAvailability: fixture.available }))
vi.mock('./lib/secondaryUi', () => ({ S: { panel: {}, note: {}, lbl: {}, input: {}, btnSecondary: {}, btnGhost: {} } }))
vi.mock('./auth/tokens', () => ({ T: { text1: '#fff', text2: '#ddd', text3: '#999' } }))
import Pilot from './SproutsJobsPilot.jsx'

function find(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) { const found = find(child, predicate); if (found) return found }
    return null
  }
  if (!node?.props) return null
  return predicate(node) ? node : find(node.props.children, predicate)
}
function button(tree, label) { return find(tree, node => node.type === 'button' && node.props.children === label) }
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
