import { beforeEach, describe, expect, it, vi } from 'vitest'

const hooks = vi.hoisted(() => ({ current: null }))
const fixture = vi.hoisted(() => ({ scope: 'alice', preview: vi.fn(), approve: vi.fn() }))

vi.mock('react', async importOriginal => {
  const react = await importOriginal()
  function slot(create) {
    const h = hooks.current, index = h.cursor++
    return h.values[index] ??= create()
  }
  return {
    ...react,
    useState(initial) {
      const state = slot(() => ({ current: typeof initial === 'function' ? initial() : initial }))
      return [state.current, next => { state.current = typeof next === 'function' ? next(state.current) : next }]
    },
    useRef(initial) { return slot(() => ({ current: initial })) },
    useEffect(effect, deps) {
      const state = slot(() => ({ deps: null, cleanup: null }))
      if (!deps || !state.deps || deps.some((value, index) => !Object.is(value, state.deps[index])) || deps.length !== state.deps.length) {
        hooks.current.effects.push(() => {
          state.cleanup?.(); state.deps = deps; state.cleanup = effect()
        })
      }
    },
  }
})
vi.mock('./lib/accountScope', () => ({ activeAccountScope: () => fixture.scope }))
vi.mock('./lib/jobDescriptionImport', () => ({ previewJobDescription: fixture.preview }))
vi.mock('./lib/connectedSources', () => ({ approveSelectedSource: fixture.approve }))
vi.mock('./lib/secondaryUi', () => ({ S: {
  panel: {}, note: {}, lbl: {}, input: {}, btnSecondary: {}, btnPrimary: {},
} }))
vi.mock('./auth/tokens', () => ({ workspaceTheme: {
  text1: '#111', text2: '#333', text3: '#666', font: 'sans-serif',
  surface1: '#fff', surface2: '#eee', accentBorder: '#0aa',
} }))

const { default: JobDescriptionImport } = await import('./JobDescriptionImport.jsx')

function harness(props) {
  const h = { cursor: 0, values: [], effects: [] }
  return {
    render() {
      h.cursor = 0; h.effects = []; hooks.current = h
      try {
        const tree = JobDescriptionImport(props)
        h.effects.forEach(effect => effect())
        return tree
      } finally { hooks.current = null }
    },
    unmount() { for (const state of h.values) state.cleanup?.() },
  }
}

function find(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) { const hit = find(child, predicate); if (hit) return hit }
    return null
  }
  if (!node?.props) return null
  return predicate(node) ? node : find(node.props.children, predicate)
}

function button(tree, label) {
  return find(tree, node => node.type === 'button' && node.props.children === label)
}

function text(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return node?.props ? text(node.props.children) : ''
}

const url = 'https://boards.greenhouse.io/acme/jobs/4711'
const input = {
  provider: 'publicjob', title: 'Platform Engineer — Acme', sourceId: url,
  text: 'Canonical URL: https://boards.greenhouse.io/acme/jobs/4711\nBuild reliable systems.',
  connectedAccountId: null, accountLabel: '', revision: 'rev-1', selectedByUser: true, kitId: 'kit-a',
}
const preview = { ...input, accountScope: 'alice', sha256: 'abcdef', sizeBytes: 123 }

function panel() {
  return harness({ kits: [{ id: 'kit-a', title: 'Acme role' }] })
}

function enterUrl(h) {
  const field = find(h.render(), node => node.props.id === 'public-jd-url')
  field.props.onChange({ target: { value: url } })
}

async function ready(h) {
  enterUrl(h)
  await button(h.render(), 'Fetch & review posting').props.onClick()
  const checkbox = find(h.render(), node => node.type === 'input' && node.props.type === 'checkbox')
  checkbox.props.onChange({ target: { checked: true } })
}

beforeEach(() => {
  fixture.scope = 'alice'
  fixture.preview.mockReset()
  fixture.approve.mockReset()
  fixture.preview.mockResolvedValue({ input, preview })
})

describe('JobDescriptionImport panel', () => {
  it('shows the complete preview and requires explicit approval before import', async () => {
    fixture.approve.mockResolvedValue({ record: { title: input.title }, existing: false })
    const h = panel()
    await ready(h)

    let tree = h.render()
    expect(find(tree, node => node.props['data-mm-jd-preview'])?.props.children).toBe(input.text)
    expect(button(tree, 'Approve & import JD').props.disabled).toBe(false)
    expect(fixture.preview).toHaveBeenCalledWith(url, { kitId: 'kit-a' })

    await button(tree, 'Approve & import JD').props.onClick()
    expect(fixture.approve).toHaveBeenCalledWith(preview, input, expect.objectContaining({
      approved: true, canCommit: expect.any(Function),
    }))
    tree = h.render()
    expect(find(tree, node => node.props['data-mm-jd-preview'])).toBeNull()
    expect(text(tree)).toContain('Imported')
    h.unmount()
  })

  it('keeps approval disabled until the review checkbox is checked', async () => {
    const h = panel()
    enterUrl(h)
    await button(h.render(), 'Fetch & review posting').props.onClick()
    const tree = h.render()
    expect(button(tree, 'Approve & import JD').props.disabled).toBe(true)
    expect(fixture.approve).not.toHaveBeenCalled()
    h.unmount()
  })

  it('binds preview and approval to the explicitly chosen Kit', async () => {
    fixture.preview.mockImplementation(async (_value, { kitId }) => ({
      input: { ...input, kitId }, preview: { ...preview, kitId },
    }))
    fixture.approve.mockResolvedValue({ record: { title: input.title }, existing: false })
    const h = harness({ kits: [{ id: 'kit-a', title: 'First Kit' }, { id: 'kit-b', title: 'Second Kit' }] })
    enterUrl(h)
    const kitSelect = find(h.render(), node => node.props.id === 'public-jd-kit')
    kitSelect.props.onChange({ target: { value: 'kit-b' } })
    await button(h.render(), 'Fetch & review posting').props.onClick()

    expect(fixture.preview).toHaveBeenCalledWith(url, { kitId: 'kit-b' })
    const tree = h.render()
    const checkbox = find(tree, node => node.type === 'input' && node.props.type === 'checkbox')
    checkbox.props.onChange({ target: { checked: true } })
    await button(h.render(), 'Approve & import JD').props.onClick()

    expect(fixture.approve).toHaveBeenCalledWith(
      expect.objectContaining({ kitId: 'kit-b' }),
      expect.objectContaining({ kitId: 'kit-b' }),
      expect.objectContaining({ approved: true }),
    )
    h.unmount()
  })

  it('does not commit a stale approval after consent changes during saving', async () => {
    let release
    fixture.approve.mockImplementation(async (_preview, _input, { canCommit }) => {
      await new Promise(resolve => { release = resolve })
      return canCommit() ? { record: { title: input.title }, existing: false } : { deferred: true }
    })
    const h = panel()
    await ready(h)
    const pending = button(h.render(), 'Approve & import JD').props.onClick()
    const checkbox = find(h.render(), node => node.type === 'input' && node.props.type === 'checkbox')
    checkbox.props.onChange({ target: { checked: false } })
    release()
    await pending

    expect(find(h.render(), node => node.props['data-mm-jd-preview'])).toBeTruthy()
    expect(text(h.render())).not.toContain('Imported')
    h.unmount()
  })
})
