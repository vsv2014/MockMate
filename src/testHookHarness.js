// Shared harness for component tests that drive hooks without a DOM:
// a controllable useState/useRef/useEffect mock plus element-tree search.
// Usage: vi.mock('react', async importOriginal =>
//   (await import('./testHookHarness.js')).createReactHookMock(fixture)(importOriginal))
export function createReactHookMock(state) {
  return async importOriginal => {
    const actual = await importOriginal()
    function slot(initial) {
      const i = state.cursor++
      if (!Object.hasOwn(state.states, i)) state.states[i] = initial()
      return i
    }
    return {
      ...actual,
      useState(initial) {
        const i = slot(() => typeof initial === 'function' ? initial() : initial)
        return [state.states[i], next => {
          state.states[i] = typeof next === 'function' ? next(state.states[i]) : next
        }]
      },
      useRef(initial) { return state.states[slot(() => ({ current: initial }))] },
      useEffect(effect) {
        const i = slot(() => false)
        if (!state.states[i]) { state.states[i] = true; state.effects.push(effect) }
      },
    }
  }
}

export function findNode(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) { const found = findNode(child, predicate); if (found) return found }
    return null
  }
  if (!node?.props) return null
  return predicate(node) ? node : findNode(node.props.children, predicate)
}

export function findButton(tree, label) {
  return findNode(tree, node => node.type === 'button' && node.props.children === label)
}

export function collectCheckboxes(tree) {
  const found = []
  const walk = node => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node?.props) return
    if (node.type === 'input' && node.props.type === 'checkbox') found.push(node)
    walk(node.props.children)
  }
  walk(tree)
  return found
}
