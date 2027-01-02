import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'

// A small DOM fixture is enough for these dependency-free static scripts. It
// intentionally models textContent/children instead of parsing HTML, which also
// makes accidental markup injection visible to the assertions.
class FakeClassList {
  constructor() { this.values = new Set() }
  add(...names) { names.forEach(name => this.values.add(name)) }
  remove(...names) { names.forEach(name => this.values.delete(name)) }
  toggle(name, force) {
    const enabled = force === undefined ? !this.values.has(name) : Boolean(force)
    if (enabled) this.values.add(name); else this.values.delete(name)
    return enabled
  }
}

class FakeElement {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase()
    this.children = []
    this.style = {}
    this.attributes = {}
    this.listeners = {}
    this.classList = new FakeClassList()
    this.value = ''
    this.hidden = false
    this._text = ''
  }
  set className(value) {
    this.classList.values = new Set(String(value || '').split(/\s+/).filter(Boolean))
  }
  get className() { return [...this.classList.values].join(' ') }
  set textContent(value) { this._text = String(value ?? ''); this.children = [] }
  get textContent() { return this._text + this.children.map(child => child.textContent).join('') }
  set innerHTML(value) { this.textContent = value }
  get innerHTML() { return this._text }
  appendChild(child) {
    this.children.push(child)
    if (this.tagName === 'SELECT' && this.children.length === 1) this.value = child.value
    return child
  }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener) }
  setAttribute(name, value) { this.attributes[name] = String(value) }
  getAttribute(name) {
    if (name === 'href' && this.href !== undefined) return this.href
    return this.attributes[name] ?? null
  }
  querySelectorAll(selector) { return selector === 'a' ? this.children.filter(child => child.tagName === 'A') : [] }
  focus() {}
  blur() {}
  select() {}
}

class FakeDocument {
  constructor(ids = {}, pages = []) {
    this.elements = Object.fromEntries(Object.entries(ids).map(([id, tag]) => [id, new FakeElement(tag)]))
    this.pages = pages
    this.baseURI = 'https://docs.example.test/docs/page.html'
    this.documentElement = new FakeElement('html')
  }
  getElementById(id) { return this.elements[id] || null }
  createElement(tag) { return new FakeElement(tag) }
  querySelectorAll(selector) {
    if (selector === '[data-search]') return this.pages
    return []
  }
  querySelector() { return null }
  addEventListener() {}
}

function inlineScript(file) {
  const html = readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8')
  return html.match(/<script>([\s\S]*?)<\/script>/)?.[1] || ''
}

function allText(node) { return node.textContent }
function allTags(node, output = []) {
  output.push(node.tagName)
  node.children.forEach(child => allTags(child, output))
  return output
}
function allHrefs(node, output = []) {
  if (node.href) output.push(node.href)
  node.children.forEach(child => allHrefs(child, output))
  return output
}

describe('static docs search rendering', () => {
  it('uses text nodes and rejects non-HTTP search links', () => {
    const unsafe = new FakeElement('a')
    unsafe.setAttribute('data-title', '<img src=x onerror=alert(1)>')
    unsafe.setAttribute('data-group', '<b>group</b>')
    unsafe.setAttribute('data-search', 'safe')
    unsafe.href = 'javascript:alert(1)'
    const relative = new FakeElement('a')
    relative.setAttribute('data-title', 'Guide')
    relative.setAttribute('data-group', 'Docs')
    relative.setAttribute('data-search', 'relative')
    relative.href = 'guide.html'
    const input = new FakeElement('input')
    const results = new FakeElement('div')
    const document = new FakeDocument({ 'docs-search-input': 'input', 'docs-search-results': 'div' }, [unsafe, relative])
    document.elements['docs-search-input'] = input
    document.elements['docs-search-results'] = results
    const window = { location: new URL('https://docs.example.test/docs/page.html') }
    vm.runInNewContext(readFileSync(new URL('../public/docs/assets/docs.js', import.meta.url), 'utf8'), {
      window, document, URL, console,
    })

    input.value = 'safe'
    input.listeners.input[0]()
    expect(results.children).toHaveLength(1)
    expect(results.children[0].href).toBe('#')
    expect(allText(results)).toContain('<img src=x onerror=alert(1)>')
    expect(allTags(results)).not.toContain('IMG')
    expect(allTags(results)).not.toContain('B')

    input.value = 'relative'
    input.listeners.input[0]()
    expect(results.children[0].href).toBe('guide.html')

    input.value = '<img src=x onerror=alert(1)>'
    input.listeners.input[0]()
    expect(allText(results)).toContain('<img src=x onerror=alert(1)>')
    expect(allTags(results)).not.toContain('IMG')

    input.value = 'no-such-page-<img src=x onerror=alert(1)>'
    input.listeners.input[0]()
    expect(allText(results)).toContain('<img src=x onerror=alert(1)>')
    expect(allTags(results)).not.toContain('IMG')
  })
})

describe('static skills rendering', () => {
  it('renders metadata as text, filters unsafe links, and validates shell arguments', () => {
    const data = {
      skills: [
        {
          name: 'mockmate-safe', version: '1.0.0', license: 'MIT', description: 'Safe skill',
          summary: '<script>alert(1)</script>', readme: 'javascript:alert(1)', source: 'https://evil.test/source',
        },
        { name: 'bad;touch /tmp/pwn', version: '1', license: 'MIT', description: 'bad', summary: 'bad', readme: '', source: '' },
      ],
      agents: [{ id: 'claude-code', label: 'Claude Code', flag: 'verified' }, { id: 'bad;id', label: 'Bad' }],
    }
    const ids = Object.fromEntries(['grid', 'agent', 'q', 'global-cmd', 'global-copy', 'empty'].map(id => [id, id === 'agent' ? 'select' : 'div']))
    const document = new FakeDocument(ids)
    const window = { MOCKMATE_SKILLS: data }
    vm.runInNewContext(inlineScript('skills.html'), {
      window, document, URL, navigator: { clipboard: { writeText: async () => {} } }, setTimeout, console,
    })

    const grid = document.getElementById('grid')
    expect(grid.children).toHaveLength(1)
    expect(allText(grid)).toContain('<script>alert(1)</script>')
    expect(allTags(grid)).not.toContain('SCRIPT')
    expect(allHrefs(grid).every(href => href.startsWith('https://github.com/vsv2014/MockMate/'))).toBe(true)
    expect(document.getElementById('agent').children).toHaveLength(1)
    expect(document.getElementById('global-cmd').textContent)
      .toBe('npx skills add vsv2014/MockMate --skill mockmate-safe -a claude-code')
    expect(document.getElementById('global-copy').disabled).toBe(false)
  })
})
