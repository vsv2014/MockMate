import { useEffect, useRef, useState } from 'react'
import { workspaceTheme as T } from './auth/tokens'
import { activeAccountScope } from './lib/accountScope'
import { isManaged } from './lib/aiMode'
import { downloadTextFile } from './lib/clipboard'
import {
  exportReactiveResume, importReactiveResume, linkReactiveResume,
  listReactiveResumes, previewReactiveResume, reactiveResumeStatus, unlinkReactiveResume,
} from './lib/reactiveResumeClient'

const panel = {
  padding: '16px 18px', borderRadius: T.rCard, border: `1px solid ${T.borderStrong}`,
  background: T.surface1, minWidth: 0, marginTop: 14,
}
const input = {
  boxSizing: 'border-box', width: '100%', minWidth: 0, padding: '10px 12px',
  background: T.surface2, border: `1px solid ${T.borderStrong}`, color: T.text1,
  borderRadius: 8, fontSize: 14, fontFamily: T.font,
}
const action = {
  maxWidth: '100%', minWidth: 0, whiteSpace: 'normal', padding: '9px 14px', borderRadius: 9,
  color: T.text1, border: `1px solid ${T.accentBorder}`, background: T.accentSoft,
  fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: T.font,
}
const quiet = { ...action, color: T.text2, border: `1px solid ${T.borderStrong}`, background: 'transparent' }
const note = { fontSize: 12, color: T.text3, lineHeight: 1.5 }
const lbl = { display: 'block', fontSize: 12, color: T.text2, margin: '10px 0 4px' }

/**
 * Reactive Resume account connector. The API key is sent once to the hosted
 * backend over the authenticated connection, encrypted at rest there, and
 * never shown again. Import always previews career text first and confirms
 * against the resume's current updatedAt — the same rule as local JSON
 * import, so the account path cannot silently overwrite your profile.
 */
export default function ReactiveResumeConnect() {
  const scope = useRef(activeAccountScope()).current
  const [status, setStatus] = useState(null)
  const [origin, setOrigin] = useState('https://rxresu.me')
  const [apiKey, setApiKey] = useState('')
  const [resumes, setResumes] = useState([])
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const pending = useRef(null)
  const eligible = () => isManaged() && scope !== 'guest' && scope === activeAccountScope()

  useEffect(() => {
    const controller = new AbortController()
    void reactiveResumeStatus(scope, controller.signal)
      .then(result => { if (!controller.signal.aborted) setStatus(result) })
      .catch(() => {})
    return () => { controller.abort(); pending.current?.abort() }
  }, [scope])

  async function run(action, success) {
    if (!eligible() || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await action(controller.signal)
      if (pending.current === controller && eligible() && success) setMessage(success)
      return result ?? null
    } catch {
      if (pending.current === controller && eligible()) {
        setError('Reactive Resume connector request failed. Nothing was saved.')
      }
      return null
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false) }
    }
  }

  const linked = status?.linked === true

  return (
    <section style={panel} aria-label="Reactive Resume account connector">
      <div style={{ fontSize: 14, fontWeight: 600, color: T.text1 }}>Reactive Resume account</div>
      {!eligible() || status?.available === false ? (
        <p role="status" style={note}>Reactive Resume account sync is available on hosted accounts. Local JSON file import in Resume Materials still works offline.</p>
      ) : !linked ? (
        <>
          <p style={note}>
            Create a key in Reactive Resume → Settings → Developer (read-only is enough to import). The key is
            encrypted on the MockMate server and sent only to your instance. You can unlink any time.
          </p>
          <label htmlFor="rr-origin" style={lbl}>Instance address</label>
          <input id="rr-origin" style={input} value={origin} disabled={busy}
            onChange={event => setOrigin(event.target.value)} />
          <label htmlFor="rr-api-key" style={lbl}>API key (rr_…)</label>
          <input id="rr-api-key" style={input} type="password" autoComplete="off" value={apiKey} disabled={busy}
            onChange={event => setApiKey(event.target.value)} />
          <button type="button" style={{ ...action, marginTop: 10 }} disabled={!apiKey.trim() || busy}
            onClick={async () => {
              const result = await run(signal => linkReactiveResume(scope, {
                origin: origin.trim(), apiKey: apiKey.trim(),
              }, signal), 'Reactive Resume linked.')
              if (result) {
                setApiKey('')
                setStatus({ linked: true, available: true, origin: result.origin })
              }
            }}>
            {busy ? 'Linking…' : 'Link Reactive Resume'}
          </button>
        </>
      ) : (
        <>
          <p role="status" style={note}>
            Linked to {status.origin}. Importing replaces the shared résumé text after preview — contact
            fields and hidden entries are never imported.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <button type="button" style={action} disabled={busy} onClick={async () => {
              const result = await run(signal => listReactiveResumes(scope, signal))
              if (result) setResumes(result.resumes || [])
            }}>List my résumés</button>
            <button type="button" style={quiet} disabled={busy} onClick={async () => {
              const result = await run(signal => unlinkReactiveResume(scope, signal), 'Unlinked. Also revoke the key in Reactive Resume.')
              if (result) { setStatus({ linked: false, available: true }); setResumes([]); setPreview(null) }
            }}>Unlink</button>
          </div>
          {resumes.map(resume => (
            <div key={resume.id} style={{ borderTop: `1px solid ${T.border}`, padding: '10px 0' }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: T.text1 }}>{resume.name}</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                <button type="button" style={quiet} disabled={busy} onClick={async () => {
                  const result = await run(signal => previewReactiveResume(scope, resume.id, signal))
                  if (result) setPreview(result)
                }}>Preview import</button>
                <button type="button" style={quiet} disabled={busy} onClick={async () => {
                  const result = await run(signal => exportReactiveResume(scope, resume.id, signal),
                    'Full résumé JSON downloaded.')
                  if (result) {
                    downloadTextFile(
                      `mockmate-reactive-resume-${resume.id}.json`,
                      JSON.stringify(result.data, null, 2), 'application/json')
                  }
                }}>Download full JSON</button>
              </div>
            </div>
          ))}
          {preview && (
            <div style={{ marginTop: 12 }}>
              <p style={note}>Review the extracted career text for “{preview.name}”. Nothing is saved yet.</p>
              <textarea aria-label="Reactive Resume import preview" readOnly rows={8} style={{ ...input, resize: 'vertical' }}
                value={preview.text} />
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button type="button" style={action} disabled={busy} onClick={async () => {
                  const result = await run(signal => importReactiveResume(
                    scope, preview.resumeId, preview.updatedAt, signal),
                    'Résumé imported into your shared profile.')
                  if (result) setPreview(null)
                }}>Use this résumé</button>
                <button type="button" style={quiet} disabled={busy} onClick={() => setPreview(null)}>Cancel import</button>
              </div>
            </div>
          )}
        </>
      )}
      {message && <p role="status" style={note}>{message}</p>}
      {error && <p role="alert" style={{ ...note, color: '#fca5a5' }}>{error}</p>}
    </section>
  )
}
