import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { purgeScopedStorage } from './lib/accountScope.js'

const hooks = vi.hoisted(() => ({ current: null }))
const saveSession = vi.hoisted(() => vi.fn())
vi.mock('react', async importOriginal => {
  const react = await importOriginal()
  function slot(create) {
    const { values } = hooks.current
    const index = hooks.current.cursor++
    return values[index] ??= create()
  }
  return {
    ...react,
    useState(initial) {
      const state = slot(() => ({ current: typeof initial === 'function' ? initial() : initial }))
      return [state.current, value => { state.current = typeof value === 'function' ? value(state.current) : value }]
    },
    useRef: initial => slot(() => ({ current: initial })),
    useCallback: callback => callback,
    useLayoutEffect: effect => slot(() => ({ cleanup: effect() })),
  }
})
vi.mock('./Room', () => ({ default: 'duo-room-fixture' }))
vi.mock('./SoloFeedback', () => ({ default: 'duo-report-fixture' }))
vi.mock('./lib/profile', () => ({ loadProfile: () => ({ name: 'Practice participant' }), saveProfile: vi.fn() }))
vi.mock('./history', () => ({ saveSessionAsync: saveSession }))

const { default: Duo } = await import('./Duo.jsx')
const legacyKey = 'mm-duo-recent-v1'
const roomA = `mock-${'a'.repeat(32)}`
const roomB = `mock-${'b'.repeat(32)}`
const recent = (room, targetRole) => ({ room, targetRole, role: 'candidate' })
let scope, storage

function setLocation(path = '/') {
  vi.stubGlobal('location', new URL(path, 'http://localhost:3002'))
  vi.stubGlobal('history', {
    state: { navigation: 'present' },
    replaceState: vi.fn((_, title, url) => { location.href = new URL(String(url), location.href).href }),
  })
}

function harness() {
  const fixture = { cursor: 0, values: [] }
  function render() {
    fixture.cursor = 0
    hooks.current = fixture
    try { return Duo({ onHome: vi.fn() }) } finally { hooks.current = null }
  }
  return { render, unmount: () => fixture.values.forEach(value => value.cleanup?.()) }
}

function findElement(tree, predicate) {
  if (Array.isArray(tree)) {
    for (const child of tree) {
      const found = findElement(child, predicate)
      if (found) return found
    }
    return null
  }
  if (!tree?.props) return null
  return predicate(tree) ? tree : findElement(tree.props.children, predicate)
}

function clickButton(tree, label) {
  const button = findElement(tree, node => node.type === 'button' && (Array.isArray(node.props.children)
    ? node.props.children.join('') : node.props.children) === label)
  expect(button).toBeTruthy()
  button.props.onClick()
}

function startRoom(h) {
  clickButton(h.render(), 'Create a room →')
  return h.render()
}

beforeEach(() => {
  scope = 'first-account'
  storage = new Map()
  saveSession.mockReset()
  saveSession.mockResolvedValue({ id: 'stored-duo' })
  setLocation()
  vi.stubGlobal('sessionStorage', { getItem: () => scope })
  vi.stubGlobal('localStorage', {
    getItem: vi.fn(key => storage.get(key) ?? null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
    key: index => [...storage.keys()][index] ?? null,
    get length() { return storage.size },
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('Duo room ownership', () => {
  it('shows the active account recents without reading ownerless installation-level records', () => {
    const legacy = JSON.stringify([recent(roomA, 'Legacy interview')])
    storage.set(legacyKey, legacy)
    storage.set(`${legacyKey}::first-account`, JSON.stringify([recent(roomA, 'First account interview')]))
    storage.set(`${legacyKey}::second-account`, JSON.stringify([recent(roomB, 'Second account interview')]))
    scope = 'second-account'

    const lobby = harness().render()

    expect(findElement(lobby, node => node.key === roomB)).toBeTruthy()
    expect(findElement(lobby, node => node.key === roomA)).toBeNull()
    expect(localStorage.getItem).not.toHaveBeenCalledWith(legacyKey)
    expect(storage.get(legacyKey)).toBe(legacy)
  })

  it('writes new recents only for their account and removes them through account deletion', () => {
    const first = startRoom(harness()).props.session.room
    scope = 'second-account'
    const second = startRoom(harness()).props.session.room
    expect(JSON.parse(storage.get(`${legacyKey}::first-account`))[0].room).toBe(first)
    expect(JSON.parse(storage.get(`${legacyKey}::second-account`))[0].room).toBe(second)
    expect(storage.has(legacyKey)).toBe(false)

    purgeScopedStorage('first-account')
    expect(storage.has(`${legacyKey}::first-account`)).toBe(false)
    expect(storage.has(`${legacyKey}::second-account`)).toBe(true)
  })

  it.each(['room', 'duo'])('accepts and consumes an explicit %s invite without replacing unrelated URL state', key => {
    setLocation(`/?${key}=${roomA}&view=duo#join`)
    const h = harness()
    clickButton(h.render(), `Join room ${roomA} →`)
    expect(h.render().props.session.room).toBe(roomA)
    expect(location.search).toBe('?view=duo')
    expect(location.hash).toBe('#join')
    expect(history.replaceState).toHaveBeenCalledWith(history.state, '', expect.anything())
  })

  it('keeps locally created codes out of the next account URL', () => {
    setLocation('/?view=duo#join')
    startRoom(harness())
    expect(history.replaceState).not.toHaveBeenCalled()
    expect(location.search).toBe('?view=duo')
    expect(location.hash).toBe('#join')
  })

  it('does not save a completed report after the originating account changes', async () => {
    const h = harness()
    const room = startRoom(h)
    scope = 'second-account'
    await room.props.onEnd({ overallScore: 75 }, [{ role: 'candidate', text: 'Sample answer' }])
    expect(saveSession).not.toHaveBeenCalled()
  })

  it('invalidates an in-progress History save when the Duo run is left', async () => {
    const pending = Promise.withResolvers()
    saveSession.mockReturnValue(pending.promise)
    const h = harness()
    const room = startRoom(h)
    const scoring = room.props.onEnd({ overallScore: 75 }, [])
    const canCommit = saveSession.mock.calls[0]?.[1]?.canCommit
    expect(canCommit?.()).toBe(true)
    room.props.onLeave()
    expect(canCommit()).toBe(false)
    pending.resolve({ id: 'stored-duo' })
    await scoring
    expect(findElement(h.render(), node => node.type === 'duo-report-fixture')).toBeNull()
  })

  it('does not save a report delivered after the Duo component has unmounted', async () => {
    const h = harness()
    const room = startRoom(h)
    h.unmount()
    await room.props.onEnd({ overallScore: 75 }, [])
    expect(saveSession).not.toHaveBeenCalled()
  })
})
