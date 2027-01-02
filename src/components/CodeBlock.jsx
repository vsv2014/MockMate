import React, { useState } from 'react'
import { T } from '../auth/tokens'
import { copyText } from '../lib/clipboard'

// Lightweight, dependency-free syntax highlighter — generic across Python/JS/
// Java/C++/Go/TS. Tokenizes comments, strings, numbers, and common keywords;
// good enough for a read-at-a-glance hint, no heavy library in the bundle.
const CODE_KEYWORDS = new Set([
  'function','def','return','if','else','elif','for','while','class','const','let','var',
  'int','long','float','double','void','bool','boolean','char','string','str','public','private',
  'protected','static','new','import','from','export','async','await','try','catch','except',
  'finally','throw','throws','raise','break','continue','in','of','is','not','and','or','None',
  'null','nil','true','false','True','False','this','self','super','struct','func','fn','package',
  'interface','type','enum','switch','case','default','do','lambda','yield','with','as','typeof',
  'instanceof','extends','implements','abstract','final','override','val','var','print','println','echo'
])
function highlightCode(code) {
  const re = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][A-Za-z0-9_$]*)|(\s+)|([^\sA-Za-z0-9_$]+)/g
  const out = []
  let m, i = 0
  while ((m = re.exec(code)) !== null) {
    let color = '#e6edf3'
    if (m[1]) color = '#8b949e'                              // comment
    else if (m[2]) color = '#a5d6ff'                         // string
    else if (m[3]) color = '#79c0ff'                         // number
    else if (m[4]) color = CODE_KEYWORDS.has(m[4]) ? '#ff7b72' : '#e6edf3'  // keyword / identifier
    out.push(<span key={i++} style={{ color }}>{m[0]}</span>)
  }
  return out
}

// ── Code block with one-tap copy + syntax highlighting — the core of Coding mode ──
export function CodeBlock({ code, runnableCode, language, fontScale = 2 }) {
  const [copied, setCopied] = useState(false)
  const [copiedRunnable, setCopiedRunnable] = useState(false)
  async function copy() {
    const ok = await copyText(code || '')
    if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1500) }
  }
  async function copyRunnable() {
    const ok = await copyText(runnableCode || '')
    if (ok) { setCopiedRunnable(true); setTimeout(() => setCopiedRunnable(false), 1500) }
  }
  const isJavaScript = /^(javascript|js|node|nodejs)$/i.test(String(language || '').trim())
  const hasSeparateRunnable = Boolean(runnableCode && String(runnableCode).trim() !== String(code || '').trim())
  return (
    <div style={{ background: '#0d1117', border: '1px solid #1f2733', borderRadius: 8, marginBottom: 8, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 9px', borderBottom: '1px solid #1f2733', background: 'rgba(255,255,255,0.02)' }}>
        <span style={{ fontSize: 10 * fontScale, color: '#7d8590', fontFamily: 'monospace' }}>{language || 'code'}</span>
        <span title="Untrusted JavaScript is not executed in MockMate; copy it to an external compiler if you choose"
          style={{ marginLeft: 'auto', color: '#7d8590', fontSize: Math.max(20, 9 * fontScale) }}>
          {isJavaScript ? 'Run disabled for security' : 'Preview · copy to run externally'}
        </span>
        <button onClick={copy} title="Copy the clean interview-platform solution" style={{ marginLeft: 6, background: copied ? 'rgba(34,197,94,0.15)' : 'rgba(255,255,255,0.06)', color: copied ? '#4ade80' : T.text2, border: 'none', borderRadius: 5, padding: '2px 7px', fontSize: 10 * fontScale, fontWeight: 600, cursor: 'pointer' }}>
          {copied ? '✓ Copied' : '⧉ Solution'}
        </button>
        {hasSeparateRunnable && <button onClick={copyRunnable} title="Copy standalone code for Programiz or another online compiler"
          style={{ background: copiedRunnable ? 'rgba(34,197,94,0.15)' : 'rgba(255,255,255,0.06)', color: copiedRunnable ? '#4ade80' : T.text2, border: 'none', borderRadius: 5, padding: '2px 7px', fontSize: 10 * fontScale, fontWeight: 600, cursor: 'pointer' }}>
          {copiedRunnable ? '✓ Copied' : '⧉ Runnable'}
        </button>}
      </div>
      <pre style={{ margin: 0, padding: '10px 12px', overflowX: 'auto', maxHeight: 260 }}>
        <code style={{ fontFamily: T.fontMono, fontSize: 12 * fontScale, lineHeight: 1.6, color: '#e6edf3', whiteSpace: 'pre' }}>{highlightCode(code || '')}</code>
      </pre>
      {hasSeparateRunnable && <details style={{ borderTop: '1px solid #1f2733' }}>
        <summary style={{ padding: '6px 10px', cursor: 'pointer', color: '#7d8590', fontSize: 10 * fontScale }}>Runnable version · online compiler</summary>
        <pre style={{ margin: 0, padding: '10px 12px', overflowX: 'auto', maxHeight: 220, borderTop: '1px solid #1f2733' }}>
          <code style={{ fontFamily: T.fontMono, fontSize: 12 * fontScale, lineHeight: 1.6, color: '#e6edf3', whiteSpace: 'pre' }}>{highlightCode(runnableCode)}</code>
        </pre>
      </details>}
    </div>
  )
}
