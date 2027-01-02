import { T } from '../auth/tokens.js'

function addElement(doc, parent, tag, text, cssText = '', className = '') {
  const element = doc.createElement(tag)
  if (className) element.className = className
  if (cssText) element.style.cssText = cssText
  if (text !== undefined) element.textContent = String(text ?? '')
  parent.appendChild(element)
  return element
}

/**
 * Render the floating hint window without interpreting hint or transcript text
 * as HTML. Document Picture in Picture has its own document, so all nodes must
 * be created through that document rather than the opener's document.
 */
export function renderHintToPip(pip, { hint: h, hintLoading: loading, question = '', theme = T } = {}) {
  const doc = pip?.document
  if (!doc?.body || typeof doc.createElement !== 'function') return false
  const body = doc.body
  body.textContent = ''
  body.style.cssText = `margin:0;padding:0;background:${theme.bg};`
  const root = addElement(doc, body, 'div', undefined,
    `font-family:${theme.font};font-size:26px;color:${theme.text1};padding:14px;height:100%;box-sizing:border-box;background:${theme.bg};`)
  addElement(doc, root, 'div', '🤖 AI Co-pilot',
    'font-weight:700;font-size:28px;margin-bottom:4px;color:#a78bfa;')
  addElement(doc, root, 'div', 'floating hint window — always verify your meeting share preview',
    `font-size:20px;color:${theme.text3};margin-bottom:10px;`)
  if (question) {
    addElement(doc, root, 'div', question,
      `color:${theme.text2};font-size:22px;margin-bottom:10px;border-left:2px solid ${theme.borderStrong};padding-left:8px;font-style:italic;`)
  }
  if (loading) {
    addElement(doc, root, 'p', 'Generating hints…', `color:${theme.text3};margin:0;`)
    return true
  }
  if (!h) {
    addElement(doc, root, 'p', 'Waiting for next question…', `color:${theme.text3};margin:0;`)
    return true
  }
  if (h.resumeRelevant) {
    addElement(doc, root, 'span', '✓ Resume-relevant',
      'background:#14532d;color:#4ade80;border-radius:4px;padding:2px 7px;font-size:22px;margin-bottom:8px;display:inline-block;')
  }
  addElement(doc, root, 'div', 'Key points:', `font-weight:600;margin:8px 0 4px;color:${theme.text1};`)
  const list = addElement(doc, root, 'ul', undefined, `margin:0 0 10px;padding-left:18px;color:${theme.text1};`)
  const points = Array.isArray(h.keyPoints) ? h.keyPoints : []
  for (const point of points) addElement(doc, list, 'li', point, 'margin-bottom:3px;')
  if (h.watchOut) {
    addElement(doc, root, 'div', `⚠ ${String(h.watchOut)}`, `color:#f59e0b;font-size:24px;`)
  }
  return true
}
