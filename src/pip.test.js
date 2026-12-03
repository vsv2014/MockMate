import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { mountPip } from './pip.js'

function renderAnswer(answer) {
  const root = { innerHTML: '' }
  const doc = {
    defaultView: { addEventListener() {} },
    createElement: () => ({}),
    getElementById: () => root,
    body: { appendChild(script) { runInNewContext(script.textContent, context) } },
  }
  let channel
  const context = {
    document: doc,
    window: doc.defaultView,
    BroadcastChannel: class { constructor() { channel = this } },
  }
  mountPip(doc)
  channel.onmessage({ data: {
    type: 'update', transcript: [{ isQuestion: true, text: 'Fixture', hint: {}, answer }],
  } })
  return root.innerHTML
}

describe('Live picture-in-picture answer content', () => {
  it('keeps additional detail available on a short answer', () => {
    expect(renderAnswer('Use FIFO. Enqueue. Dequeue. Peek. Never sort.'))
      .toContain('<summary')
  })

  it('renders fenced text literally and keeps code indentation', () => {
    const rendered = renderAnswer('A short example.\n\n```xml\n  <item>Two & three</item>\n```')
    expect(rendered).toContain('<pre><code>  &lt;item&gt;Two &amp; three&lt;/item&gt;')
    expect(rendered).not.toContain('<item>')
  })
})
