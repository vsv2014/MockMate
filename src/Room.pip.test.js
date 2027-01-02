import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./Room.jsx', import.meta.url), 'utf8')

describe('Room floating-hint wiring', () => {
  it('passes question text rather than the transcript question ID', () => {
    expect(source).toContain('setPipQuestion(question)')
    expect(source).toContain('question: pipQuestion')
    expect(source).not.toContain('question: lastHintQuestion.current')
  })

  it('uses the safe PiP renderer and does not leave stale window state on pagehide', () => {
    expect(source).toContain("import { renderHintToPip } from './lib/pipHint'")
    expect(source).not.toContain('pip.document.body.innerHTML')
    expect(source).toContain('if (pipWindowRef.current !== pip) return')
    expect(source).toContain('setMeetingMode(true)')
  })
})
