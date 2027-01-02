import { existsSync, readdirSync, readFileSync } from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Static checks over the published website: `public/**/*.html` plus its shared
// assets. No browser is available in this environment (the Playwright browser
// binaries are not downloadable here), so these assertions are deliberately
// limited to what markup and CSS can prove:
//   • every internal link and asset resolves to a file that exists
//   • every image has an alt attribute, every decorative inline SVG is hidden
//     from assistive technology
//   • no inline event handler attribute exists (the precondition for enforcing
//     a Content-Security-Policy without 'unsafe-inline' — audit P1-13)
//   • a keyboard user can bypass the repeated navigation on every page that
//     has one, and the closed mobile docs drawer is out of the tab order
// Behaviour that needs a layout engine (focus rings, modal focus restore,
// reveal-on-scroll) is NOT asserted here and stays an open gate.

const here = path.dirname(fileURLToPath(import.meta.url))
const publicRoot = path.join(here, '..', 'public')

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.name.endsWith('.html')) out.push(full)
  }
  return out
}

const pages = walk(publicRoot).sort()

/** Markup only: inline <script> and <style> bodies are removed, so a link
 *  template inside JavaScript is never mistaken for an anchor in the page. */
function markup(html) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
}

function tags(source, name) {
  return [...source.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map(match => match[0])
}

function attribute(tag, name) {
  const match = tag.match(new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i'))
  return match ? match[1] : null
}

const idsOf = file => new Set([...markup(readFileSync(file, 'utf8')).matchAll(/\bid\s*=\s*"([^"]+)"/gi)].map(m => m[1]))

describe('public website markup', () => {
  it('scans the published page set', () => {
    expect(pages.length).toBeGreaterThanOrEqual(35)
  })

  it('has no anchor without an href', () => {
    const offenders = []
    for (const file of pages) {
      for (const tag of tags(markup(readFileSync(file, 'utf8')), 'a')) {
        if (attribute(tag, 'href') === null) offenders.push(`${path.relative(publicRoot, file)}: ${tag}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('resolves every internal link and asset reference', () => {
    const missing = []
    for (const file of pages) {
      const body = markup(readFileSync(file, 'utf8'))
      const rel = path.relative(publicRoot, file)
      for (const tag of [...tags(body, 'a'), ...tags(body, 'link'), ...tags(body, 'img'), ...tags(body, 'script')]) {
        const ref = attribute(tag, 'href') ?? attribute(tag, 'src')
        if (!ref) continue
        if (/^(https?:|mailto:|tel:|data:|javascript:)/i.test(ref)) continue
        const [rawTarget, fragment] = ref.split('#')
        const rawPath = rawTarget.split('?')[0]
        if (rawPath === '' || rawPath === '/') {
          if (fragment && !idsOf(file).has(fragment)) missing.push(`${rel}: #${fragment}`)
          continue
        }
        const target = rawPath.startsWith('/')
          ? path.join(publicRoot, decodeURIComponent(rawPath))
          : path.resolve(path.dirname(file), decodeURIComponent(rawPath))
        if (!existsSync(target)) { missing.push(`${rel}: ${ref}`); continue }
        if (fragment && /\.html$/i.test(target) && !idsOf(target).has(fragment)) missing.push(`${rel}: ${ref}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('gives every image an alt attribute', () => {
    const offenders = []
    for (const file of pages) {
      for (const tag of tags(markup(readFileSync(file, 'utf8')), 'img')) {
        if (attribute(tag, 'alt') === null) offenders.push(`${path.relative(publicRoot, file)}: ${tag.slice(0, 90)}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('hides decorative inline SVGs from assistive technology', () => {
    const offenders = []
    for (const file of pages) {
      const body = markup(readFileSync(file, 'utf8'))
      for (const tag of tags(body, 'svg')) {
        const labelled = /aria-hidden\s*=\s*"true"/i.test(tag) || /role\s*=\s*"img"/i.test(tag)
        if (!labelled) offenders.push(`${path.relative(publicRoot, file)}: ${tag.slice(0, 70)}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('keeps inline event handler attributes out of the markup (CSP precondition)', () => {
    const offenders = []
    for (const file of pages) {
      const body = markup(readFileSync(file, 'utf8'))
      const handlers = [...body.matchAll(/\son[a-z]+\s*=\s*"[^"]*"/gi)].map(m => m[0])
      if (handlers.length) offenders.push(`${path.relative(publicRoot, file)}: ${handlers.join(', ')}`)
    }
    expect(offenders).toEqual([])
  })

  it('offers a skip link on every page that repeats a navigation', () => {
    const offenders = []
    for (const file of pages) {
      const body = markup(readFileSync(file, 'utf8'))
      const mainIndex = body.search(/<main\b/i)
      if (mainIndex < 0) continue
      const navBefore = /<nav\b/i.test(body.slice(0, mainIndex))
      const skip = /<a\b[^>]*href="#[^"]+"[^>]*>/i.exec(body.slice(0, mainIndex))
      if (!navBefore) continue
      const target = skip && attribute(skip[0], 'href')
      if (!target || !idsOf(file).has(target.slice(1))) offenders.push(path.relative(publicRoot, file))
    }
    expect(offenders).toEqual([])
  })
})

describe('docs site keyboard behaviour', () => {
  // Minimal DOM, same approach as static-pages.test.js: docs.js is dependency
  // free, so its keyboard handling can be exercised without a browser.
  class ClassList {
    constructor() { this.values = new Set() }
    add(...names) { names.forEach(name => this.values.add(name)) }
    remove(...names) { names.forEach(name => this.values.delete(name)) }
    contains(name) { return this.values.has(name) }
    toggle(name, force) {
      const on = force === undefined ? !this.values.has(name) : Boolean(force)
      if (on) this.values.add(name); else this.values.delete(name)
      return on
    }
  }
  class El {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase(); this.classList = new ClassList()
      this.attributes = {}; this.listeners = {}; this.focused = 0
    }
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener) }
    setAttribute(name, value) { this.attributes[name] = String(value) }
    getAttribute(name) { return this.attributes[name] ?? null }
    focus() { this.focused += 1 }
    closest() { return null }
    querySelectorAll() { return [] }
  }
  class Doc {
    constructor(els) { this.els = els; this.documentElement = new El('html'); this.listeners = {} }
    getElementById(id) { return this.els[id] || null }
    createElement(tag) { return new El(tag) }
    querySelectorAll() { return [] }
    querySelector() { return null }
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener) }
  }

  function load() {
    const els = {
      'theme-toggle': new El('button'), 'menu-btn': new El('button'),
      'docs-sidebar': new El('aside'), 'docs-scrim': new El('div'),
    }
    const document = new Doc(els)
    vm.runInNewContext(readFileSync(path.join(publicRoot, 'docs/assets/docs.js'), 'utf8'), {
      window: { location: new URL('https://docs.example.test/docs/page.html') }, document, URL, console,
    })
    return { els, document }
  }

  it('closes the mobile drawer on Escape and returns focus to its trigger', () => {
    const { els, document } = load()
    const { 'menu-btn': menuBtn, 'docs-sidebar': sidebar } = els
    menuBtn.listeners.click[0]()
    expect(sidebar.classList.contains('open')).toBe(true)
    expect(menuBtn.getAttribute('aria-expanded')).toBe('true')

    document.listeners.keydown.forEach(listener => listener({ key: 'Escape' }))
    expect(sidebar.classList.contains('open')).toBe(false)
    expect(menuBtn.getAttribute('aria-expanded')).toBe('false')
    expect(menuBtn.focused).toBe(1)
  })

  it('leaves the drawer alone when Escape is pressed while it is closed', () => {
    const { els, document } = load()
    document.listeners.keydown.forEach(listener => listener({ key: 'Escape' }))
    expect(els['docs-sidebar'].classList.contains('open')).toBe(false)
    expect(els['menu-btn'].focused).toBe(0)
  })

  it('takes a closed mobile drawer out of the tab order, not just off screen', () => {
    const css = readFileSync(path.join(publicRoot, 'docs/assets/docs.css'), 'utf8')
    const mobile = css.slice(css.lastIndexOf('@media (max-width:760px)'))
    expect(mobile).toMatch(/\.sidebar\{[^}]*visibility:hidden/)
    expect(mobile).toMatch(/\.sidebar\.open\{[^}]*visibility:visible/)
  })
})
