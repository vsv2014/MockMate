import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { activeAccountScope } from '../lib/accountScope'
import { T } from '../auth/tokens'
import { DESKTOP_RETENTION_CHOICES_DAYS, DESKTOP_RETENTION_DAYS } from '../../shared/policy/recording.js'

const buttonStyle = {
  border: `1px solid ${T.borderStrong}`,
  borderRadius: 7,
  padding: '7px 10px',
  background: T.surface2,
  color: T.text1,
  font: 'inherit',
  cursor: 'pointer',
}

function formatBytes(value) {
  const bytes = Number(value)
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unknown size'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let size = bytes
  let unit = -1
  do { size /= 1024; unit += 1 } while (size >= 1024 && unit < units.length - 1)
  return `${size.toFixed(size >= 10 ? 0 : 1)} ${units[unit]}`
}

function formatDuration(durationMs) {
  if (durationMs == null || !Number.isFinite(Number(durationMs)) || Number(durationMs) < 0) return 'Duration unavailable'
  const seconds = Math.floor(Number(durationMs) / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`
}

function formatDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Unknown date'
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function readableError(code) {
  const messages = {
    recording_disabled_in_build: 'New recording and MP4 export are not included in this build.',
    recording_operation_failed: 'The local recording request failed. Retry the action.',
    recording_active: 'Stop the active recording before playback, export, or deletion.',
    recording_media_unavailable: 'The local media file is not available.',
    recording_export_unavailable: 'MP4 export is unavailable because the bundled encoder is missing.',
    recording_legacy_cleanup_failed: 'An older plaintext recording could not be safely migrated. New recordings are blocked until local storage can be resolved.',
    recordings_delete_all_failed: 'MockMate could not remove local recordings. Retry after resolving the local storage issue.',
    recording_secure_storage_unavailable: 'OS secure storage is unavailable, so new recordings cannot start.',
    recording_encryption_key_missing: 'The encryption key for saved recordings is missing. Existing files were left unchanged; bulk deletion is still available.',
    recording_encryption_key_unavailable: 'MockMate could not unlock saved recordings. Existing files were left unchanged; bulk deletion is still available.',
    recording_secure_storage_unavailable: 'OS secure storage is unavailable, so new recordings cannot start.',
    recording_retention_policy_invalid: 'That retention choice is not available. Existing recordings were not changed.',
    recording_retention_unavailable: 'The account retention preference could not be read. Existing recordings were left unchanged.',
    recording_retention_invalid: 'The saved retention preference could not be read. Existing recordings were left unchanged.',
    recording_scope_not_authorized: 'This account is no longer authorized for the local recording library. Sign in again and retry.',
    scope_not_authorized: 'This account is no longer authorized for the local recording library. Sign in again and retry.',
    recording_scope_suspended: 'This account’s local recording operations are paused while its session changes.',
    recording_scope_draining: 'Local recording operations are stopping for an account change. Retry after switching is complete.',
    recording_scope_deleting: 'Local recording operations are paused during account deletion.',
    recording_operation_cancelled: 'The local recording operation was stopped because the account changed.',
    recording_operation_busy: 'A local recording operation did not stop in time. No source files were removed; retry after closing playback or export.',
    recording_media_integrity_error: 'The encrypted recording failed an integrity check. The source was retained for recovery.',
    ffmpeg_unavailable: 'MP4 export is unavailable because the bundled encoder is missing.',
    insufficient_disk_space: 'There is not enough free disk space for an MP4 export.',
    disk_space_unavailable: 'Free disk space could not be checked.',
    mp4_export_failed: 'FFmpeg could not create the MP4. The original local recording is unchanged.',
    mp4_export_invalid: 'The encoder produced an invalid MP4. The original local recording is unchanged.',
  }
  return messages[code] || 'This local recording action failed. The source recording was retained.'
}

export function LocalRecordingsLibrary({ runId = null, sessions = [], recordingsState = null }) {
  const bridge = typeof window !== 'undefined' ? window.electronAPI?.recordings : null
  const scope = activeAccountScope()
  const [localPlayback, setLocalPlayback] = useState({})
  const [playbackScope, setPlaybackScope] = useState(scope)
  const visiblePlayback = playbackScope === scope ? localPlayback : {}
  const [busyId, setBusyId] = useState('')
  const [bulkBusy, setBulkBusy] = useState(false)
  const [retentionBusy, setRetentionBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const [exportProgress, setExportProgress] = useState(null)

  const ownedState = useLocalRecordingIndex(bridge, scope)
  const state = recordingsState || ownedState
  const records = useMemo(() => {
    const rows = Array.isArray(state.records) ? state.records : []
    return runId ? rows.filter(record => record.runId === runId) : rows
  }, [state.records, runId])
  const sessionsById = useMemo(() => new Map(sessions.map(session => [session.id, session])), [sessions])

  useEffect(() => {
    setLocalPlayback({})
    setPlaybackScope(scope)
    setActionError('')
    setNotice('')
    setExportProgress(null)
    setBusyId('')
    setBulkBusy(false)
    setRetentionBusy(false)
  }, [scope])

  useEffect(() => {
    if (!bridge?.onExportProgress) return undefined
    return bridge.onExportProgress(payload => {
      if (payload?.id && payload?.progress != null) {
        setExportProgress({ id: payload.id, progress: Math.max(0, Math.min(1, Number(payload.progress) || 0)) })
      }
    })
  }, [bridge])

  const stopPlayback = useCallback(id => {
    setLocalPlayback(current => {
      const next = { ...current }
      delete next[id]
      return next
    })
  }, [])

  async function requestAction(record, op, extra = {}) {
    if (!bridge) return null
    setBusyId(record.id)
    setActionError('')
    setNotice('')
    try {
      const result = await bridge.request({ op, scope, id: record.id, ...extra })
      if (scope !== activeAccountScope()) return null
      if (!result?.ok) throw new Error(result?.code || 'recording_operation_failed')
      return result.value
    } catch (error) {
      if (scope === activeAccountScope()) setActionError(readableError(error?.message || error?.code))
      return null
    } finally {
      if (scope === activeAccountScope()) setBusyId('')
    }
  }

  async function play(record) {
    if (visiblePlayback[record.id]?.url) {
      stopPlayback(record.id)
      return
    }
    const result = await requestAction(record, 'playback-url')
    if (result?.url) setLocalPlayback(current => ({ ...current, [record.id]: { url: result.url, error: '' } }))
  }

  async function exportMp4(record) {
    setExportProgress({ id: record.id, progress: 0 })
    const result = await requestAction(record, 'export-mp4')
    if (!result) {
      setExportProgress(null)
      return
    }
    setExportProgress(null)
    if (result.cancelled) return
    setNotice(`MP4 exported locally: ${result.fileName || 'video.mp4'}`)
  }

  async function deleteRecording(record) {
    const confirmed = window.confirm(
      `Permanently delete this local ${record.container?.toUpperCase() || 'video'} recording? This does not delete the transcript session or MP4 exports saved elsewhere.`
    )
    if (!confirmed) return
    const result = await requestAction(record, 'delete')
    if (!result?.deleted) return
    stopPlayback(record.id)
    setNotice('Local recording deleted. The transcript session and exported copies saved elsewhere were not changed.')
    await state.refresh?.()
  }

  async function deleteAllRecordings() {
    if (!bridge || bulkBusy) return
    const active = (Array.isArray(state.records) ? state.records : []).some(record => record.status === 'recording')
    if (active) {
      setActionError('Stop the active recording before deleting local recordings.')
      return
    }
    const confirmed = window.confirm(
      'Permanently delete all app-managed local recordings for this account from this device? This does not delete transcript sessions or MP4 exports saved elsewhere.'
    )
    if (!confirmed) return
    setBulkBusy(true)
    setActionError('')
    setNotice('')
    try {
      const result = await bridge.request({ op: 'delete-all', scope })
      if (scope !== activeAccountScope()) return
      if (!result?.ok) throw new Error(result?.code || 'recordings_delete_all_failed')
      setLocalPlayback({})
      const count = Number(result.value?.count) || 0
      setNotice(`Deleted ${count} app-managed local recording${count === 1 ? '' : 's'}. Transcript sessions and MP4 exports saved elsewhere were not changed.`)
      await state.refresh?.()
    } catch (error) {
      if (scope === activeAccountScope()) setActionError(readableError(error?.message || error?.code))
    } finally {
      if (scope === activeAccountScope()) setBulkBusy(false)
    }
  }

  async function changeRetention(value) {
    if (!bridge || retentionBusy) return
    const policy = value === 'keep-until-deleted'
      ? { mode: 'keep-until-deleted' }
      : { mode: 'days', days: Number(value) }
    if (policy.mode === 'days' && ![7, 30, 90].includes(policy.days)) return
    setRetentionBusy(true)
    setActionError('')
    setNotice('')
    try {
      const result = await bridge.request({ op: 'set-retention', scope, policy })
      if (scope !== activeAccountScope()) return
      if (!result?.ok) throw new Error(result?.code || 'recording_retention_unavailable')
      setNotice('Retention saved for new recordings only. Existing recordings keep their current retention policy.')
      await state.refresh?.()
    } catch (error) {
      if (scope === activeAccountScope()) setActionError(readableError(error?.message || error?.code))
    } finally {
      if (scope === activeAccountScope()) setRetentionBusy(false)
    }
  }

  async function adoptLegacyRecordings(count, policy) {
    if (!bridge || retentionBusy || count <= 0 || !policy) return
    const policyText = policy.mode === 'keep-until-deleted' ? 'keep until manually deleted' : `${policy.days} days from each recording’s original creation date`
    const confirmed = window.confirm(
      `Adopt the current account retention preference (${policyText}) for ${count} legacy recording${count === 1 ? '' : 's'}? Older recordings may become eligible for automatic deletion on the next cleanup. This cannot be undone. MP4 exports saved elsewhere are not managed by MockMate.`
    )
    if (!confirmed) return
    setRetentionBusy(true)
    setActionError('')
    setNotice('')
    try {
      const result = await bridge.request({ op: 'adopt-legacy-retention', scope })
      if (scope !== activeAccountScope()) return
      if (!result?.ok) throw new Error(result?.code || 'recording_retention_unavailable')
      const adopted = Number(result.value?.adopted) || 0
      setNotice(`Retention adopted for ${adopted} legacy recording${adopted === 1 ? '' : 's'}. Some may become eligible for deletion on the next cleanup.`)
      await state.refresh?.()
    } catch (error) {
      if (scope === activeAccountScope()) setActionError(readableError(error?.message || error?.code))
    } finally {
      if (scope === activeAccountScope()) setRetentionBusy(false)
    }
  }

  if (!bridge) return null

  const allRecords = Array.isArray(state.records) ? state.records : []
  const allCount = allRecords.length
  const captureDisabled = state.status?.captureDisabled === true || import.meta.env?.VITE_LOCAL_RECORDING_CAPTURE_DISABLED === 'true'
  // A clean recording-disabled install need not show an empty recorder library.
  // Retain existing test recordings and cleanup access, including on storage errors.
  if (captureDisabled && !state.loading && !state.error && !allCount && (state.status?.encryptionAtRest === true)) return null
  const hasActiveRecording = allRecords.some(record => record.status === 'recording')
  const legacyProtectedCount = allRecords.filter(record => record.retentionPolicy?.mode === 'legacy-protected').length
  const retentionPolicy = state.status?.retentionPolicy || (
    Number.isInteger(Number(state.status?.retentionDays)) && Number(state.status?.retentionDays) > 0
      ? { mode: 'days', days: Number(state.status.retentionDays) }
      : null
  )
  const retentionValue = retentionPolicy?.mode === 'keep-until-deleted'
    ? 'keep-until-deleted'
    : retentionPolicy?.mode === 'days' ? String(retentionPolicy.days) : String(DESKTOP_RETENTION_DAYS)
  const retentionEnabled = state.status?.encryptionAtRest === true && !state.status?.retentionError && !!retentionPolicy
  const heading = runId
    ? 'Local recording for this session'
    : `Local recordings on this device${state.loading ? ' · checking' : state.error ? ' · needs attention' : ` (${allCount})`}`
  const content = (
    <>
      {captureDisabled ? (
        <div role="note" style={{ color: T.text3, fontSize: 12, padding: '5px 0 8px' }}>New local recording and MP4 export are disabled in this build. Existing recordings keep their retention policies; you can remove existing app-managed media here.</div>
      ) : state.status?.encryptionAtRest === true ? (
        <div role="note" style={{ color: T.text3, fontSize: 12, padding: '5px 0 8px' }}>
          App-managed media and manifests are encrypted on this device. New recordings {retentionPolicy?.mode === 'days'
            ? `are automatically deleted after ${retentionPolicy.days} days from creation when the encrypted store is readable.`
            : retentionPolicy?.mode === 'keep-until-deleted'
              ? 'are kept until you delete them.'
              : 'use the account retention preference, which is currently unavailable.'}
          {' '}Changing this preference affects new recordings only. Existing recordings keep their current policy. Legacy recordings are protected from automatic expiry until you explicitly adopt a policy. If the OS-wrapped key is unavailable, files are left untouched; use bulk deletion to remove them. MP4 exports saved elsewhere are outside this cleanup.
        </div>
      ) : state.status && (
        <div role="note" style={{ color: T.warn, fontSize: 12, padding: '5px 0 8px' }}>
          Encryption status cannot be confirmed; new recordings are blocked. Bulk deletion remains available. Exports saved elsewhere are not managed here.
        </div>
      )}
      {state.status?.retentionError && <div role="alert" style={{ color: T.warn, fontSize: 12, padding: '4px 0 8px' }}>
        The account retention preference could not be read, so it cannot be changed or adopted yet. Existing recordings were left unchanged.
      </div>}
      {!captureDisabled && !runId && state.status?.encryptionAtRest === true && <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '4px 0 8px' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: T.text2, fontSize: 13 }}>
          New recording retention
          <select aria-label="New recording retention" value={retentionValue}
            disabled={retentionBusy || !retentionEnabled} onChange={event => void changeRetention(event.currentTarget.value)}
            style={{ ...buttonStyle, opacity: retentionEnabled ? 1 : 0.6 }}>
            {DESKTOP_RETENTION_CHOICES_DAYS.map(days => <option key={days} value={days}>
              {days} days{days === DESKTOP_RETENTION_DAYS ? ' (default)' : ''}
            </option>)}
            <option value="keep-until-deleted">Keep until I delete them</option>
          </select>
        </label>
        {retentionBusy && <span role="status" style={{ color: T.text3, fontSize: 12 }}>Saving retention…</span>}
      </div>}
      {!runId && legacyProtectedCount > 0 && <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '4px 0 8px' }}>
        <button type="button" disabled={retentionBusy || !retentionEnabled}
          onClick={() => void adoptLegacyRecordings(legacyProtectedCount, retentionPolicy)}
          style={{ ...buttonStyle, opacity: retentionEnabled ? 1 : 0.55 }}>
          {retentionBusy ? 'Updating retention…' : `Adopt retention for ${legacyProtectedCount} legacy recording${legacyProtectedCount === 1 ? '' : 's'}`}
        </button>
        <span style={{ color: T.text3, fontSize: 12 }}>Adoption uses each recording’s original creation date; older recordings may become eligible for deletion on the next cleanup.</span>
      </div>}
      {state.loading && <div role="status" style={{ color: T.text2, padding: '10px 0' }}>Loading local recordings…</div>}
      {state.error && <div role="alert" style={{ color: '#fca5a5', padding: '8px 0' }}>{state.error} <button type="button" onClick={() => state.refresh?.()} style={buttonStyle}>Retry</button></div>}
      {!captureDisabled && state.status?.supported === false && state.status?.platform !== 'win32' && <div role="status" style={{ color: T.warn, padding: '8px 0' }}>New recording and system-audio capture are Windows-first; macOS/Linux capture is not enabled.</div>}
      {!runId && <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '4px 0 8px' }}>
        <button type="button" disabled={bulkBusy || hasActiveRecording} onClick={() => void deleteAllRecordings()}
          style={{ ...buttonStyle, color: '#fecaca', borderColor: 'rgba(248,113,113,.45)', opacity: bulkBusy || hasActiveRecording ? 0.55 : 1 }}>
          {bulkBusy ? 'Deleting local recordings…' : 'Delete all local recordings'}
        </button>
        {hasActiveRecording && <span style={{ color: T.warn, fontSize: 12 }}>Stop the active recording first.</span>}
      </div>}
      {!state.loading && !records.length && (
        <div style={{ color: T.text3, padding: '9px 0' }}>
          {runId ? 'No local media recording is attached to this session.' : 'No saved local recordings yet.'}
        </div>
      )}
      {records.map(record => {
        const session = sessionsById.get(record.runId)
        const sessionLabel = session?.kitSnapshot?.name || session?.setup?.kitName || session?.label || ''
        const isExporting = exportProgress?.id === record.id
        const playback = visiblePlayback[record.id]
        const canPlay = record.canPlay === true && Number(record.byteLength) > 0 && record.status !== 'recording'
        const canExport = !captureDisabled && state.status?.mp4Export === true && canPlay
        const dateText = formatDate(record.startedAt)
        return (
          <article key={record.id} style={{ border: `1px solid ${T.border}`, borderRadius: 9, padding: 12, marginTop: 9, background: T.surface1 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0, flex: '1 1 230px' }}>
                <div style={{ color: T.text1, fontWeight: 650 }}>{record.source?.name || 'Screen recording'} · {formatDuration(record.durationMs)}</div>
                <div style={{ color: T.text2, fontSize: 12, marginTop: 3 }}>
                  {dateText} · {record.status === 'interrupted' ? 'Recovered / interrupted' : record.status === 'complete' ? 'Saved' : record.status}
                  {' · '}{formatBytes(record.byteLength)} · {record.settings?.width || '?'}×{record.settings?.height || '?'}
                </div>
                {sessionLabel && <div style={{ color: T.text3, fontSize: 12, marginTop: 3 }}>Session: {sessionLabel}</div>}
                {record.audio?.webcam && <div style={{ color: T.text3, fontSize: 12, marginTop: 3 }}>Webcam picture-in-picture included</div>}
                {record.retentionPolicy?.mode === 'legacy-protected' && <div style={{ color: T.text3, fontSize: 12, marginTop: 3 }}>
                  Legacy recording · protected from automatic expiry until you explicitly adopt a retention policy.
                </div>}
                {record.retentionPolicy?.mode === 'keep-until-deleted' && <div style={{ color: T.text3, fontSize: 12, marginTop: 3 }}>
                  Retention: keep until manually deleted.
                </div>}
                {record.retentionPolicy?.mode === 'days' && <div style={{ color: T.text3, fontSize: 12, marginTop: 3 }}>
                  Retention: {record.retentionPolicy.days} days{record.retentionExpiresAt ? ` · eligible for cleanup after ${formatDate(record.retentionExpiresAt)}` : ''}.
                </div>}
                {record.consentAttestation && <div style={{ color: T.text3, fontSize: 12, marginTop: 3 }}>
                  Local-user assertion saved {formatDate(record.consentAttestation.assertedAt)} · not verified proof of participant consent
                </div>}
                {record.failureCode && <div style={{ color: T.warn, fontSize: 12, marginTop: 3 }}>Recording note: {record.failureCode.replaceAll('_', ' ')}</div>}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" disabled={!canPlay || busyId === record.id} onClick={() => void play(record)} style={buttonStyle}>
                  {playback?.url ? 'Close playback' : canPlay ? 'Play' : 'No playable media'}
                </button>
                {!captureDisabled && <button type="button" disabled={!canExport || busyId === record.id || isExporting} onClick={() => void exportMp4(record)} style={{ ...buttonStyle, opacity: canExport ? 1 : 0.55 }}
                  title={!captureDisabled && state.status?.mp4Export ? 'Export an H.264/AAC MP4 to a location you choose' : 'MP4 export is unavailable until the bundled FFmpeg build is installed'}>
                  {isExporting ? `Exporting ${Math.round((exportProgress.progress || 0) * 100)}%` : 'Export MP4'}
                </button>}
                <button type="button" disabled={record.status === 'recording' || busyId === record.id} onClick={() => void deleteRecording(record)} style={{ ...buttonStyle, color: '#fecaca', borderColor: 'rgba(248,113,113,.45)' }}>
                  Delete media
                </button>
              </div>
            </div>
            {playback?.url && <div style={{ marginTop: 10 }}>
              <video
                controls
                preload="metadata"
                src={playback.url}
                aria-label={`Playback of local recording from ${record.source?.name || 'screen'}`}
                onError={() => setLocalPlayback(current => ({ ...current, [record.id]: { ...current[record.id], error: 'Playback could not be opened. The local source file is retained.' } }))}
                style={{ display: 'block', width: '100%', maxHeight: 420, background: '#020617', borderRadius: 7 }}
              />
              {playback.error && <div role="alert" style={{ color: '#fca5a5', fontSize: 12, marginTop: 5 }}>{playback.error}</div>}
            </div>}
          </article>
        )
      })}
      {actionError && <div role="alert" style={{ color: '#fca5a5', marginTop: 10 }}>{actionError}</div>}
      {notice && <div role="status" style={{ color: T.success, marginTop: 10 }}>{notice}</div>}
      {records.some(record => record.canPlay) && state.status?.mp4Export !== true && (
        <div style={{ color: T.text3, fontSize: 12, marginTop: 9 }}>MP4 export is unavailable until the bundled FFmpeg binary is installed and validated for this platform.</div>
      )}
    </>
  )

  if (runId) {
    return (
      <section aria-label={heading} style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: 14, margin: '0 0 16px', background: T.surface1 }}>
        <h2 style={{ fontSize: 16, color: T.text1, margin: '0 0 3px' }}>{heading}</h2>
        {content}
      </section>
    )
  }

  return (
    <details style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: '0 14px', margin: '0 0 16px', background: T.surface1 }}>
      <summary style={{ cursor: 'pointer', padding: '13px 0', color: T.text1, fontWeight: 650 }}>{heading}</summary>
      <div style={{ paddingBottom: 14 }}>{content}</div>
    </details>
  )
}

function useLocalRecordingIndex(bridge, scope) {
  const [snapshot, setSnapshot] = useState({ scope: null, records: [], status: null, loading: false, error: '' })

  const refresh = useCallback(async () => {
    if (!bridge) return
    let latestStatus = null
    setSnapshot(current => ({
      scope,
      records: current.scope === scope ? current.records : [],
      status: current.scope === scope ? current.status : null,
      loading: true,
      error: '',
    }))
    try {
      const statusResult = await bridge.request({ op: 'status', scope })
      if (scope !== activeAccountScope()) return
      if (!statusResult?.ok) throw new Error(statusResult?.code || 'recording_operation_failed')
      latestStatus = statusResult.value || null
      const result = await bridge.request({ op: 'list', scope })
      if (scope !== activeAccountScope()) return
      if (!result?.ok) throw new Error(result?.code || 'recording_operation_failed')
      setSnapshot({ scope, records: Array.isArray(result.value) ? result.value : [], status: statusResult.value, loading: false, error: '' })
    } catch (requestError) {
      if (scope === activeAccountScope()) {
        setSnapshot(current => ({
          scope,
          records: current.scope === scope ? current.records : [],
          status: latestStatus || (current.scope === scope ? current.status : null),
          loading: false,
          error: readableError(requestError?.message || requestError?.code),
        }))
      }
    }
  }, [bridge, scope])

  useEffect(() => { void refresh() }, [refresh])
  if (snapshot.scope !== scope) return { scope, records: [], status: null, loading: true, error: '', refresh }
  return { ...snapshot, refresh }
}

export { formatBytes as formatRecordingBytes, formatDuration as formatRecordingDuration }
