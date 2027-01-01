import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ResumeMaterials } from './secondaryUi.jsx'

it('offers existing PDF and local Reactive Resume JSON controls without overwriting the profile on render', () => {
  const onPatch=vi.fn()
  const markup=renderToStaticMarkup(<ResumeMaterials resume="Existing profile text" onPatch={onPatch} />)
  expect(markup).toContain('Existing profile text')
  expect(markup).toContain('Upload a PDF resume')
  expect(markup).toContain('Import Reactive Resume JSON')
  expect(markup).toContain('application/json,.json')
  expect(markup).not.toContain('Use this résumé')
  expect(onPatch).not.toHaveBeenCalled()
})
