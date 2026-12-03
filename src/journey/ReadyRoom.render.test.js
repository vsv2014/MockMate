import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { readyRoomVoiceAction } from './readyRoomVoiceAction.js'

const voiceFixture = vi.hoisted(() => ({ current: null, testStates: 0 }))
vi.mock('react', async importOriginal => {
  const react = await importOriginal()
  return { ...react, useState(initial) {
    const fixture = voiceFixture.current
    if (fixture && initial?.status === 'checking' && Array.isArray(initial.providers)) {
      return react.useState({ status: 'ready', providers: [{ id: 'mock' }], deepgram: true, error: '', managedLiveRoute: fixture.managedLiveRoute })
    }
    if (fixture && initial?.status === 'idle' && initial.message === '') {
      const test = voiceFixture.testStates++
      if (test === 0) return react.useState({ status: fixture.aiStatus || 'passed', message: '', pinned: fixture.pinned })
      if (test === 1) return react.useState({ status: fixture.status, message: '' })
    }
    if (fixture && initial === 'microphone') return react.useState(fixture.audioSource)
    if (fixture?.protectionStatus && initial === 'idle') return react.useState(fixture.protectionStatus)
    if (fixture && Array.isArray(initial)) return react.useState([{ id: 'screen:1', name: 'Display 1' }])
    return react.useState(initial)
  } }
})

// Provider status never resolves here: this is a render contract test of the
// Ready Room preflight screen, not of the local service.
vi.mock('../lib/apiClient', () => ({ apiFetch: vi.fn(() => new Promise(() => {})) }))
vi.mock('../lib/productIntelligence', () => ({ trackProductEvent: vi.fn() }))
vi.mock('../useDeepgram', () => ({
  useDeepgram: () => ({ active: voiceFixture.current?.audioSource === 'microphone' && voiceFixture.current.active }),
}))
vi.mock('../useSystemAudio', () => ({
  useSystemAudio: () => ({ active: voiceFixture.current?.audioSource === 'screen:1' && voiceFixture.current.active }),
}))

const { InterviewKitsScreen, JourneyHome, ReadyRoom } = await import('./JourneyScreens.jsx')
const { normalizeInterviewKit } = await import('../lib/interviewKits')

const kit = normalizeInterviewKit({
  id: 'kit-ready-room-contract',
  title: 'Senior Backend Engineer',
  targetRole: 'Senior Backend Engineer',
  targetCompany: 'Acme',
  resume: 'Backend engineer with 9 years of API and streaming experience.',
})

function renderReadyRoom(overrides = {}) {
  return renderToString(React.createElement(ReadyRoom, {
    kit,
    onOpenKits: () => {},
    onEditKit: () => {},
    onSettings: () => {},
    onContinueLive: () => {},
    onApplyProtection: async () => ({ ok: true }),
    isLinux: false,
    stealth: true,
    ...overrides,
  }))
}

function renderVoiceFixture(status, active, audioSource = 'microphone') {
  voiceFixture.current = { status, active, audioSource }
  voiceFixture.testStates = 0
  try { return renderReadyRoom() } finally { voiceFixture.current = null }
}

const primaryButton = html => html.match(/<button\b[^>]*data-mm-ready-room-primary="1"[^>]*>[^<]*<\/button>/)?.[0]
const audioSelect = html => html.match(/<select\b[^>]*aria-label="Ready Room audio source"[^>]*>/)?.[0]
const buttonsWithLabel = (html, label) => (html.match(/<button\b[^>]*>[^<]*<\/button>/g) || [])
  .filter(button => button.endsWith(`>${label}</button>`))

describe('Ready Room (linear preflight)', () => {
  it('keeps the Live action button reachable — it must not sit in a hidden container', () => {
    const html = renderReadyRoom()
    // v1.6.4 shipped the whole action rail inside <aside style="display:none">, which
    // removed the only path from the Ready Room into Live setup.
    expect(html).toContain('data-mm-ready-room-primary="1"')
    expect(html).not.toMatch(/display:\s*none/)
    expect(html).not.toContain('<aside')
  })

  it('puts the next action before the four checks in reading order', () => {
    const html = renderReadyRoom()
    const order = [
      'data-mm-ready-room-primary="1"',
      'Interview context',
      'AI answer service',
      'Microphone → Deepgram',
      'Screen-share privacy',
    ].map(marker => {
      const at = html.indexOf(marker)
      expect(at, `${marker} missing`).toBeGreaterThan(-1)
      return at
    })
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // The primary label depends on live preflight state; the CTA itself never does.
    expect(html).toMatch(/Continue to Live setup|Complete readiness checks|Checking services|Run the AI test|Test (microphone|system audio)|Configure|Add context|Create an Interview Kit|Review Linux risk|privacy check/)
  })

  it('does not misrepresent a microphone check as verified System Audio', () => {
    const html = renderReadyRoom()
    expect(html).toContain('Microphone and meeting playback are tested separately')
    expect(html).toContain('System Audio')
    expect(html).toContain('Microphone — includes your voice')
    expect(html).not.toContain('System playback verified')
  })

  it.each([
    ['unavailable', 'Managed Live route unavailable'],
    ['cooling', 'Managed Live providers cooling'],
  ])('offers a free service recheck when Managed Live is %s despite global providers', (managedLiveRoute, label) => {
    voiceFixture.current = { status: 'idle', active: false, audioSource: 'microphone', managedLiveRoute }
    voiceFixture.testStates = 0
    try {
      const html = renderReadyRoom()
      expect(html).toContain(label)
      expect(primaryButton(html)).toContain('Retry the AI service check')
      expect(html).not.toContain('Test AI round trip')
      expect(html).not.toContain('Round trip verified')
    } finally { voiceFixture.current = null }
  })

  it('allows the explicit AI test when an older server reports providers without Managed route metadata', () => {
    voiceFixture.current = { status: 'idle', active: false, audioSource: 'microphone', aiStatus: 'idle' }
    voiceFixture.testStates = 0
    try {
      const html = renderReadyRoom()
      expect(primaryButton(html)).toContain('Run the AI test')
      expect(html).toContain('Test AI round trip')
    } finally { voiceFixture.current = null }
  })

  it('offers an explicit recovery when the saved BYOK selection fails before Live setup', () => {
    voiceFixture.current = { status: 'idle', active: false, audioSource: 'microphone', aiStatus: 'failed', pinned: true }
    voiceFixture.testStates = 0
    try {
      const html = renderReadyRoom()
      expect(html).toContain('Switch Live to Automatic')
      expect(primaryButton(html)).toContain('Retry the AI test')
    } finally { voiceFixture.current = null }
  })

  it('asks for a Kit when none is selected instead of showing a dead action rail', () => {
    const html = renderReadyRoom({ kit: null })
    expect(html).toContain('Open Interview Kits')
    expect(html).not.toContain('data-mm-ready-room-primary="1"')
  })

  it.each([['idle', 'Apply OS protection'], ['passed', 'Confirm share preview']])(
    'offers the actual privacy action with protection %s',
    (protectionStatus, label) => {
      voiceFixture.current = { status: 'passed', active: false, audioSource: 'microphone', protectionStatus }
      voiceFixture.testStates = 0
      try {
        const html = renderReadyRoom()
        expect(primaryButton(html)).toContain(label)
        expect(html).toContain('I checked the meeting share preview')
        expect(html).not.toContain('Continue to Live setup')
      } finally { voiceFixture.current = null }
    },
  )

  it('keeps the main Stop button usable while listening and locks source selection', () => {
    const html = renderVoiceFixture('listening', true, 'screen:1')
    expect(primaryButton(html)).toContain('>Stop voice test<')
    expect(primaryButton(html)).not.toContain(' disabled=')
    const stopButtons = buttonsWithLabel(html, 'Stop voice test')
    expect(stopButtons).toHaveLength(2)
    expect(stopButtons.every(button => !button.includes(' disabled='))).toBe(true)
    expect(audioSelect(html)).toContain(' disabled=')
  })

  it('blocks restart and source selection while waiting for the System Audio transcript', () => {
    const html = renderVoiceFixture('finishing', false, 'screen:1')
    expect(primaryButton(html)).toContain('>Waiting for transcript…<')
    expect(primaryButton(html)).toContain(' disabled=')
    const waitingButtons = buttonsWithLabel(html, 'Waiting for transcript…')
    expect(waitingButtons).toHaveLength(2)
    expect(waitingButtons.every(button => button.includes(' disabled='))).toBe(true)
    expect(audioSelect(html)).toContain(' disabled=')
    expect(html).toContain('System Audio → Deepgram')
  })

  it('offers cancellation while the selected System Audio source is connecting', () => {
    const html = renderVoiceFixture('listening', false, 'screen:1')
    expect(primaryButton(html)).toContain('>Cancel voice test<')
    expect(primaryButton(html)).not.toContain(' disabled=')
    expect(buttonsWithLabel(html, 'Cancel voice test').filter(button => !button.includes(' disabled='))).toHaveLength(2)
    expect(audioSelect(html)).toContain(' disabled=')
    expect(html).toContain('value="screen:1" selected=""')
  })

  it('labels an idle microphone test and a verified System Audio retest separately', () => {
    const microphone = renderVoiceFixture('idle', false)
    expect(primaryButton(microphone)).toContain('>Test microphone<')
    expect(audioSelect(microphone)).not.toContain(' disabled=')
    const verified = renderVoiceFixture('passed', false, 'screen:1')
    expect(verified).toContain('System playback verified')
    expect(buttonsWithLabel(verified, 'Run test again').filter(button => !button.includes(' disabled='))).toHaveLength(2)
    expect(audioSelect(verified)).not.toContain(' disabled=')
  })
})

describe('Interview workspace onboarding', () => {
  it('offers one first-Kit action before Solo or Live is available', () => {
    const html = renderToString(React.createElement(JourneyHome, {
      onCreateFirstKit: () => {},
      onOpenKits: () => {},
      onOpenReadyRoom: () => {},
      onStartPractice: () => {},
    }))
    expect(buttonsWithLabel(html, 'Create a Kit')).toHaveLength(1)
    expect(html).not.toContain('Start Solo practice')
    expect(html).not.toContain('Open Ready Room')
  })

  it('offers one create action in the empty Kit editor', () => {
    const html = renderToString(React.createElement(InterviewKitsScreen, { kits: [], onCreate: () => {} }))
    expect(buttonsWithLabel(html, 'Create a Kit')).toHaveLength(1)
    expect(html).not.toContain('New Kit')
  })

  it('keeps the active Kit and direct session actions together and hides a one-option switcher', () => {
    const html = renderToString(React.createElement(JourneyHome, {
      activeKit: kit, kits: [kit], onOpenReadyRoom: () => {}, onStartPractice: () => {},
    }))
    expect(html).toContain(kit.title)
    expect(html).not.toContain('aria-label="Active Interview Kit"')
    expect(buttonsWithLabel(html, 'Start Solo practice')).toHaveLength(1)
    expect(buttonsWithLabel(html, 'Open Ready Room')).toHaveLength(1)
  })
})

describe('Ready Room voice actions', () => {
  it.each([
    ['idle microphone', { status: 'idle', active: false, audioSource: 'microphone' }, { action: 'start', label: 'Test microphone', disabled: false }],
    ['failed System Audio', { status: 'failed', active: false, audioSource: 'screen:1' }, { action: 'start', label: 'Test system audio', disabled: false }],
    ['connecting', { status: 'listening', active: false, audioSource: 'screen:1' }, { action: 'stop', label: 'Cancel voice test', disabled: false }],
    ['actively listening', { status: 'listening', active: true, audioSource: 'microphone' }, { action: 'stop', label: 'Stop voice test', disabled: false }],
    ['finalizing', { status: 'finishing', active: true, audioSource: 'screen:1' }, { action: null, label: 'Waiting for transcript…', disabled: true }],
    ['passed', { status: 'passed', active: false, audioSource: 'screen:1' }, { action: 'start', label: 'Run test again', disabled: false }],
  ])('chooses the correct command for %s', (_state, voice, expected) => {
    expect(readyRoomVoiceAction(voice)).toEqual(expected)
  })
})
