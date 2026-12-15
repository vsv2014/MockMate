import React from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { setActiveAccountScope } from './lib/accountScope'
import { loadInterviewKitState, normalizeInterviewKit, saveInterviewKitState } from './lib/interviewKits'
import App from './App'

const renderFixture = vi.hoisted(() => ({ view: 'kits', editor: false, draft: null, open: null, readyKit: null,
  create: null, continueLive: null, setupBack: null }))

vi.mock('react', async importOriginal => {
  const react = await importOriginal()
  return { ...react, useState(initial) {
    if (initial === 'home') {
      const [view] = react.useState(renderFixture.view)
      return [view, next => { renderFixture.view = next }]
    }
    if (renderFixture.editor) {
      if (initial === null) return react.useState(renderFixture.draft)
      if (typeof initial === 'string' && initial) return react.useState(renderFixture.draft.id)
    }
    return react.useState(initial)
  } }
})

vi.mock('./lib/desktopEnvironment.js', () => ({ inElectron: true, isLinux: false }))
vi.mock('./auth/AuthGate', () => ({ default: ({ children }) => children({ user: { id: 'kit-test-account' } }) }))
vi.mock('./Dashboard', () => ({ AppShell: ({ children }) => children }))
vi.mock('./WhatsNew', () => ({ default: () => null }))
vi.mock('./LiveCompanion', () => ({ default: ({ onSetupBack }) => { renderFixture.setupBack = onSetupBack; return null } }))

function findAction(element, label) {
  if (element?.props?.children === label && element.props.onClick) return element.props.onClick
  for (const child of React.Children.toArray(element?.props?.children)) {
    if (!React.isValidElement(child)) continue
    const action = findAction(child, label)
    if (action) return action
  }
}

vi.mock('./journey/JourneyScreens', async importOriginal => {
  const screens = await importOriginal()
  return {
    ...screens,
    InterviewKitsScreen(props) {
      // The server renderer skips the editor effect that copies the selected Kit into its draft.
      renderFixture.editor = true
      try {
        const editor = screens.InterviewKitsScreen({ ...props, previewMode: true })
        renderFixture.open = findAction(editor, 'Open in Ready Room') || findAction(editor, 'Save & open Ready Room')
        return editor
      } finally { renderFixture.editor = false }
    },
    JourneyHome({ onCreateFirstKit }) { renderFixture.create = onCreateFirstKit; return null },
    ReadyRoom({ kit, onContinueLive, onDesignRehearsal }) {
      renderFixture.readyKit = kit
      renderFixture.continueLive = onContinueLive
      renderFixture.designRehearsal = onDesignRehearsal
      return null
    },
  }
})

function memoryStorage() {
  const values = new Map()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
}

afterEach(() => vi.unstubAllGlobals())

it('creates and opens the first Kit directly from Home', () => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
  setActiveAccountScope('kit-test-account')
  renderFixture.view = 'home'
  renderToString(<App />)
  renderFixture.create()
  const persisted = loadInterviewKitState()
  expect(persisted.kits).toHaveLength(1)
  expect(persisted.activeKitId).toBe(persisted.kits[0].id)
  expect(renderFixture.view).toBe('kits')
})

it('returns from Live setup directly to Ready Room', () => {
  prepareEditedKit()
  renderFixture.open()
  renderToString(<App />)
  renderFixture.continueLive(renderFixture.readyKit, { audioSource: 'microphone' })
  expect(renderFixture.view).toBe('companion')
  renderToString(<App />)
  renderFixture.setupBack()
  expect(renderFixture.view).toBe('ready-room')
})

function prepareEditedKit({ initiallyActive = true } = {}) {
  const storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('sessionStorage', memoryStorage())
  setActiveAccountScope('kit-test-account')
  const original = normalizeInterviewKit({ id: 'kit-a', title: 'Original role', resume: 'Original background' })
  const other = normalizeInterviewKit({ id: 'kit-b', title: 'Another role' })
  expect(saveInterviewKitState({ kits: [original, other], activeKitId: initiallyActive ? original.id : other.id })).toBe(true)
  const edited = { ...original, title: 'Updated role', resume: 'Updated background' }
  Object.assign(renderFixture, { view: 'kits', draft: edited, open: null, readyKit: null })

  renderToString(<App />)
  expect(renderFixture.open).toBeTypeOf('function')
  return { edited, original, other, storage }
}

it.each([true, false])('keeps edits when opening the Ready Room, with Kit initially active = %s', initiallyActive => {
  const { edited, other } = prepareEditedKit({ initiallyActive })
  // All the production callbacks attached to this click run before the next render.
  renderFixture.open()

  expect(renderFixture.view).toBe('ready-room')
  const persisted = loadInterviewKitState()
  expect(persisted.activeKitId).toBe(edited.id)
  expect(persisted.kits[0]).toMatchObject({ id: edited.id, title: edited.title, resume: edited.resume })
  expect(persisted.kits[1]).toEqual(other)
  renderToString(<App />)
  expect(renderFixture.readyKit).toMatchObject({ id: edited.id, title: edited.title, resume: edited.resume })
})

it('keeps the editor open and the Kit unchanged if the edited draft cannot be saved', () => {
  const { original, other, storage } = prepareEditedKit({ initiallyActive: false })
  storage.setItem = () => { throw new Error('Storage quota exceeded') }

  renderFixture.open()

  expect(renderFixture.view).toBe('kits')
  expect(loadInterviewKitState()).toMatchObject({ activeKitId: other.id, kits: [original, other] })
})

it('opens Design Rehearsal from the active Kit Ready Room',()=>{
  const {edited}=prepareEditedKit()
  renderFixture.open()
  renderToString(<App />)
  expect(renderFixture.readyKit.id).toBe(edited.id)
  expect(renderFixture.designRehearsal).toBeTypeOf('function')
  renderFixture.designRehearsal()
  expect(renderFixture.view).toBe('design-rehearsal')
})
