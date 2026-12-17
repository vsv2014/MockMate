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
})
