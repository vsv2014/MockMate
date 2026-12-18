import React, { useEffect, useRef, useState } from 'react'
import { workspaceTheme as T } from './auth/tokens'
import { activeAccountScope } from './lib/accountScope'
import { approveSelectedSource } from './lib/connectedSources'
import { previewJobDescription } from './lib/jobDescriptionImport'
import { S } from './lib/secondaryUi'

const readableError = error => error?.message || 'The job description could not be imported.'

export default function JobDescriptionImport({ kits = [], activeKit = null, onOpenKits }) {
  const kitOptions = Array.isArray(kits) ? kits.filter(kit => kit?.id) : []
  const fallbackKitId = activeKit?.id || kitOptions[0]?.id || ''
  const [postingUrl, setPostingUrl] = useState('')
  const [kitChoice, setKitChoice] = useState(fallbackKitId)
  const selectedKitId = kitOptions.some(kit => kit.id === kitChoice) ? kitChoice : fallbackKitId
  const [draft, setDraft] = useState(null)
  const [preview, setPreview] = useState(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(null)
  const [message, setMessage] = useState('')
  const serialRef = useRef(0)
  const busyRef = useRef(null)
  const mountedRef = useRef(true)
  useEffect(() => () => {
    mountedRef.current = false
    serialRef.current += 1
  }, [])

  function invalidatePreview() {
    serialRef.current += 1
    busyRef.current = null
    setBusy(null)
    setDraft(null); setPreview(null); setConfirmed(false); setMessage('')
  }
  function changeUrl(value) { setPostingUrl(value); invalidatePreview() }
  function changeKit(value) { setKitChoice(value); invalidatePreview() }
  function changeConfirmed(value) {
    // A consent change during an asynchronous approval invalidates that attempt.
    serialRef.current += 1
    busyRef.current = null
    setBusy(null)
    setConfirmed(value)
  }

  async function makePreview() {
    const url = postingUrl.trim()
    const destination = selectedKitId
    if (!url || !destination) return
    const serial = ++serialRef.current
    const scope = activeAccountScope()
    const canCommit = () => mountedRef.current && serial === serialRef.current && scope === activeAccountScope()
    busyRef.current = serial
    setBusy('preview'); setMessage(''); setPreview(null); setDraft(null); setConfirmed(false)
    try {
      const result = await previewJobDescription(url, { kitId: destination })
      if (!canCommit()) return
      setDraft(result.input); setPreview(result.preview)
      setMessage('Preview ready. No AI was called and nothing has been saved.')
    } catch (error) {
      if (canCommit()) setMessage('⚠ ' + readableError(error))
    } finally {
      if (mountedRef.current && busyRef.current === serial) { busyRef.current = null; setBusy(null) }
    }
  }

  async function importApproved() {
    if (!preview || !draft || !confirmed || !selectedKitId) return
    const serial = serialRef.current
    const scope = activeAccountScope()
    const canCommit = () => mountedRef.current && serial === serialRef.current && scope === activeAccountScope()
    busyRef.current = serial
    setBusy('approve'); setMessage('')
    try {
      const { record, existing, updated, deferred } = await approveSelectedSource(preview, draft, { approved: confirmed, canCommit })
      if (deferred || !canCommit()) return
      setDraft(null); setPreview(null); setConfirmed(false)
      setMessage(existing
        ? 'This exact posting was already imported. No duplicate was created.'
        : `${updated ? 'Updated' : 'Imported'} “${record.title}” in the selected Kit. It remains excluded from AI retrieval until you enable it.`)
    } catch (error) {
      if (canCommit()) setMessage('⚠ ' + readableError(error))
    } finally {
      if (mountedRef.current && busyRef.current === serial) { busyRef.current = null; setBusy(null) }
    }
  }

  return (
    <div style={S.panel} data-mm-public-jd-import>
      <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 5 }}>Import a public job description</div>
      <p style={{ ...S.note, marginBottom: 12 }}>
        Paste a canonical Greenhouse or Lever posting URL. MockMate reads only the public ATS JSON, shows the exact text for review, and makes no AI calls. Saving requires your separate approval.
      </p>
      <label htmlFor="public-jd-url" style={S.lbl}>Public posting URL</label>
      <input
        id="public-jd-url" type="url" value={postingUrl} maxLength={512}
        placeholder="https://boards.greenhouse.io/company/jobs/12345"
        onChange={event => changeUrl(event.target.value)} style={S.input}
      />
      <label htmlFor="public-jd-kit" style={S.lbl}>Destination preparation Kit</label>
      <select id="public-jd-kit" value={selectedKitId} onChange={event => changeKit(event.target.value)} style={S.input} disabled={!kitOptions.length}>
        {!kitOptions.length && <option value="">No Interview Kit yet</option>}
        {kitOptions.map(kit => <option key={kit.id} value={kit.id}>{kit.title}</option>)}
      </select>
      {!kitOptions.length && <button type="button" style={{ ...S.btnSecondary, marginBottom: 12 }} onClick={onOpenKits}>Create or select a Kit first</button>}
      <button type="button" style={{ ...S.btnPrimary, width: 'auto', minWidth: 180 }} disabled={!!busy || !postingUrl.trim() || !selectedKitId} onClick={makePreview}>
        {busy === 'preview' ? 'Fetching & previewing…' : 'Fetch & review posting'}
      </button>
      {message && <div role={message.startsWith('⚠') ? 'alert' : 'status'} aria-live={message.startsWith('⚠') ? 'assertive' : 'polite'} style={{ ...S.note, marginTop: 12, marginBottom: 0, color: message.startsWith('⚠') ? '#fca5a5' : T.text2 }}>{message}</div>}
      {preview && draft && (
        <div style={{ marginTop: 14, padding: 12, background: T.surface2, border: `1px solid ${T.accentBorder}`, borderRadius: T.rCtrl }}>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>{preview.title}</div>
          <div style={{ fontSize: 13, color: T.text3, overflowWrap: 'anywhere' }}>
            {preview.sourceId} · {preview.sizeBytes.toLocaleString()} bytes · SHA-256 {preview.sha256.slice(0, 16)}…
          </div>
          <div style={{ fontSize: 13, color: T.text2, margin: '8px 0' }}>Complete extracted text — review before saving:</div>
          <pre data-mm-jd-preview style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 320, overflow: 'auto', fontFamily: T.font, fontSize: 14, lineHeight: 1.5, color: T.text1, margin: '0 0 12px', padding: 10, background: T.surface1, borderRadius: 8 }}>{draft.text}</pre>
          <label style={{ ...S.note, display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={confirmed} disabled={!!busy} onChange={event => changeConfirmed(event.target.checked)} />
            <span>I reviewed the complete posting and approve saving it as an unselected JD in this Kit.</span>
          </label>
          <button type="button" style={{ ...S.btnPrimary, width: 'auto', minWidth: 180 }} disabled={!!busy || !confirmed} onClick={importApproved}>
            {busy === 'approve' ? 'Saving…' : 'Approve & import JD'}
          </button>
        </div>
      )}
    </div>
  )
}
