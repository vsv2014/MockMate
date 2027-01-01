import { describe, expect, it, vi } from 'vitest'
import { MAX_RESUME_JSON_BYTES } from '../../../shared/reactiveResumeImport.js'
import { readReactiveResumePreview } from './reactiveResume'

const validResume = JSON.stringify({
  basics: { name: 'Mobile Candidate', headline: 'Backend Engineer', hidden: true },
  sections: { experience: { items: [{ company: 'Example Co', position: 'Engineer' }] } },
})

describe('mobile Reactive Resume preview', () => {
  it('reads visible career text without uploading the file', async () => {
    const text = vi.fn(async () => validResume)
    const preview = await readReactiveResumePreview({ info: () => ({ exists: true, size: 200 }), text })
    expect(preview.source).toBe('reactive-resume-json')
    expect(preview.text).toContain('Example Co')
    expect(preview.text).not.toContain('Mobile Candidate')
    expect(text).toHaveBeenCalledOnce()
  })

  it('rejects an oversized picked file before reading its contents', async () => {
    const text = vi.fn(async () => validResume)
    await expect(readReactiveResumePreview({
      info: () => ({ exists: true, size: MAX_RESUME_JSON_BYTES + 1 }), text,
    })).rejects.toThrow(/too large/)
    expect(text).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON without returning raw input', async () => {
    await expect(readReactiveResumePreview({
      info: () => ({ exists: true, size: 10 }), text: async () => '{broken',
    })).rejects.toThrow(/valid Reactive Resume/)
  })
})

it('previews current typed sections using the same shared parser', async () => {
  const raw = JSON.stringify({
    basics: {},
    sections: { certifications: { items: [{ title: 'Synthetic training credential' }] } },
    customSections: [
      { type: 'summary', title: 'Career notes', items: [{ content: 'Reviewed distributed system design.' }] },
      { type: 'summary', items: [{ content: 'Do not show hidden item', hidden: true }] },
      { type: 'references', items: [{ name: 'Do not show reference' }] },
    ],
  })
  const result = await readReactiveResumePreview({ info: () => ({ size: raw.length }), text: async () => raw })
  expect(result.text).toContain('Synthetic training credential')
  expect(result.text).toContain('Reviewed distributed system design.')
  expect(result.text).not.toContain('Do not show')
})
