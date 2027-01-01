import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LocalRecordingsLibrary, formatRecordingBytes, formatRecordingDuration } from './LocalRecordingsLibrary.jsx'

afterEach(() => vi.unstubAllGlobals())

describe('local recording history library', () => {
  it('formats file size and leaves an unknown recovered duration explicit', () => {
    expect(formatRecordingBytes(0)).toBe('0 B')
    expect(formatRecordingBytes(1024 * 1024)).toBe('1.0 MB')
    expect(formatRecordingDuration(61_000)).toBe('1:01')
    expect(formatRecordingDuration(null)).toBe('Duration unavailable')
  })

  it('shows playback, local export, and media deletion controls for the selected session only', () => {
    vi.stubGlobal('window', { electronAPI: { recordings: { request: vi.fn(), onExportProgress: vi.fn(() => () => {}) } } })
    const record = (id, runId, sourceName) => ({
      id,
      runId,
      status: 'complete',
      startedAt: '2026-12-17T10:00:00.000Z',
      durationMs: 61_000,
      byteLength: 1024 * 1024,
      source: { type: 'screen', name: sourceName },
      settings: { width: 1280, height: 720 },
      audio: { microphone: true, system: true, webcam: false },
      container: 'webm',
      canPlay: true,
    })
    const markup = renderToStaticMarkup(React.createElement(LocalRecordingsLibrary, {
      runId: 'session-a',
      sessions: [{ id: 'session-a', label: 'Platform engineer' }],
      recordingsState: {
        records: [record('record-a', 'session-a', 'Interview display'), record('record-b', 'session-b', 'Other display')],
        status: { supported: true, mp4Export: true },
        loading: false,
        error: '',
        refresh: vi.fn(),
      },
    }))

    expect(markup).toContain('Interview display')
    expect(markup).toContain('Play')
    expect(markup).toContain('Export MP4')
    expect(markup).toContain('Delete media')
    expect(markup).not.toContain('Other display')
    expect(markup).not.toContain('/home/')
  })

  it('shows the account retention controls, legacy-protection disclosure, local-user assertion disclaimer, and bulk delete action', () => {
    vi.stubGlobal('window', { electronAPI: { recordings: { request: vi.fn(), onExportProgress: vi.fn(() => () => {}) } } })
    const markup = renderToStaticMarkup(React.createElement(LocalRecordingsLibrary, {
      recordingsState: {
        records: [{
          id: 'record-a', runId: 'session-a', status: 'complete', startedAt: '2026-12-17T10:00:00.000Z',
          durationMs: 1000, byteLength: 256, source: { name: 'Display' }, settings: { width: 1280, height: 720 },
          audio: { microphone: true, system: true, webcam: false }, container: 'webm', canPlay: true,
          consentAttestation: { kind: 'local_user_assertion', statementVersion: 1, assertedAt: '2026-12-17T10:00:00.000Z' },
          retentionPolicy: { mode: 'legacy-protected' },
        }],
        status: { supported: true, encryptionAtRest: true, retentionPolicy: { mode: 'days', days: 30 }, retentionDays: 30, mp4Export: false },
        loading: false, error: '', refresh: vi.fn(),
      },
    }))

    expect(markup).toContain('encrypted on this device')
    expect(markup).toContain('automatically deleted after 30 days')
    expect(markup).toContain('New recording retention')
    expect(markup).toContain('Existing recordings keep their current policy')
    expect(markup).toContain('protected from automatic expiry until you explicitly adopt')
    expect(markup).toContain('Adopt retention for 1 legacy recording')
    expect(markup).toContain('Local-user assertion saved')
    expect(markup).toContain('not verified proof of participant consent')
    expect(markup).toContain('Delete all local recordings')
    expect(markup).toContain('MP4 exports saved elsewhere')
  })
  it('keeps existing media removable but hides new recording and export controls in a recording-disabled preview', () => {
    vi.stubGlobal('window', { electronAPI: { recordings: { request: vi.fn(), onExportProgress: vi.fn(() => () => {}) } } })
    const state = {
      records: [{ id: 'old', runId: 'r', status: 'complete', byteLength: 256, canPlay: true, source: { name: 'Old test recording' } }],
      status: { captureDisabled: true, supported: false, encryptionAtRest: true, mp4Export: false },
      error: '', loading: false,
    }
    const markup = renderToStaticMarkup(React.createElement(LocalRecordingsLibrary, { recordingsState: state }))
    expect(markup).toContain('New local recording and MP4 export are disabled')
    expect(markup).toContain('Old test recording')
    expect(markup).toContain('Delete media')
    expect(markup).toContain('Delete all local recordings')
    expect(markup).not.toContain('>Export MP4<')
    expect(markup).not.toContain('New recording retention')
    expect(renderToStaticMarkup(React.createElement(LocalRecordingsLibrary, { recordingsState: { ...state, records: [] } }))).toBe('')
  })

})
