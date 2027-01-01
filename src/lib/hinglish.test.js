import { describe, it, expect } from 'vitest'
import { LANGUAGES, STT_LANG, TTS_LANG } from './languages.js'
import { buildDeepgramListenUrl } from './deepgramTransport.js'
import { buildLiveSttKeyterms } from './liveSttKeyterms.js'

describe('Hinglish', () => {
  it('uses Deepgram code-switching, with a Hindi fallback on Nova-2', () => {
    expect(LANGUAGES).toContain('Hinglish')
    expect(buildDeepgramListenUrl({ language: STT_LANG.Hinglish })).toContain('&language=multi')
    expect(buildDeepgramListenUrl({ language: STT_LANG.Hinglish, degraded: true })).toContain('&language=hi')
  })

  it('never hands the Deepgram-only code to speech synthesis', () => {
    expect(TTS_LANG.Hinglish).toBe('en-IN')
  })
})

describe('company keyterm', () => {
  it('leads the vocabulary hints and keeps the 40-term cap', () => {
    const resume = Array.from({ length: 60 }, (_, i) => `Tool${i}`).join(' ')
    const terms = buildLiveSttKeyterms({ targetCompany: 'Tata Consultancy Services', resume })
    expect(terms[0]).toBe('Tata Consultancy Services')
    expect(terms).toHaveLength(40)
  })
})
