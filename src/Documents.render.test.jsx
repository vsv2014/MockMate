import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Documents from './Documents.jsx'
import { addDoc, setKitDocSelected } from './lib/docs.js'

const store = new Map()
vi.stubGlobal('localStorage', {
  getItem: key => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)) },
  removeItem: key => { store.delete(key) },
})

describe('Kit document render contract', () => {
  beforeEach(() => store.clear())

  it('shows an approved public JD as an opt-in attachment while hiding manual bio mirrors', () => {
    const manual = addDoc({ name: 'Manual Kit JD mirror', type: 'jd', source: 'profile', text: 'Manual job description that must remain in the profile field.', kitId: 'kit-a' })
    const imported = addDoc({ name: '[Public job description] Approved posting', type: 'jd', source: 'reviewed-import', selected: false, text: 'Reviewed public job description text.', kitId: 'kit-a' })
    const html = renderToStaticMarkup(<Documents hideBioTypes kitId="kit-a" />)

    expect(html).not.toContain(manual.name)
    expect(html).toContain(imported.name)
    expect(html).toContain(`aria-label="Select ${imported.name}"`)
    expect(html).not.toContain(`aria-label="Select ${imported.name}" checked`)

    setKitDocSelected('kit-a', imported.id, true)
    const selected = renderToStaticMarkup(<Documents hideBioTypes kitId="kit-a" />)
    expect(selected).toContain(`aria-label="Select ${imported.name}" checked`)
  })
})
