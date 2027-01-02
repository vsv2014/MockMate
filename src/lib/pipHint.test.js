import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderHintToPip } from './pipHint.js'

function node(tag) {
  let text = ''
  const value = {
    tagName: tag,
    children: [],
    style: {},
    className: '',
    appendChild(child) { this.children.push(child); return child },
  }
  Object.defineProperty(value, 'textContent', {
    get() { return text + this.children.map(child => child.textContent).join('') },
    set(next) { text = String(next ?? ''); this.children = [] },
  })
  return value
}

function fixture() {
  const body = node('body')
  return { body, pip: { document: { body, createElement: node } } }
}

describe('Document Picture in Picture hint rendering', () => {
  it('renders question and hint values as text, never as markup', () => {
    const { body, pip } = fixture()
    const question = '<img src=x onerror=alert(1)> What is the trade-off?'
    const point = '<script>alert(1)</script> Use an atomic transaction'
    expect(renderHintToPip(pip, {
      question,
      hint: { keyPoints: [point], watchOut: '<b>not markup</b>' },
    })).toBe(true)

    const text = body.textContent
    expect(text).toContain(question)
    expect(text).toContain(point)
    expect(text).toContain('<b>not markup</b>')
    const tags = []
    const visit = current => {
      tags.push(current.tagName)
      current.children.forEach(visit)
    }
    visit(body)
    expect(tags).not.toContain('img')
    expect(tags).not.toContain('script')
    expect(tags).not.toContain('b')
  })

  it('supports loading and empty states and rejects a missing PiP document', () => {
    const { body, pip } = fixture()
    renderHintToPip(pip, { hintLoading: true, question: 'Question text' })
    expect(body.textContent).toContain('Generating hints…')
    renderHintToPip(pip, { hint: null })
    expect(body.textContent).toContain('Waiting for next question…')
    expect(renderHintToPip(null)).toBe(false)
  })

  it('does not reintroduce an HTML-string renderer', () => {
    const source = readFileSync(new URL('./pipHint.js', import.meta.url), 'utf8')
    expect(source).not.toContain('innerHTML')
  })
})
