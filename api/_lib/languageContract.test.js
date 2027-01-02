import { describe, it, expect } from 'vitest'
import { answerRequirementBlock } from './interview.js'
import { CODING_LANGUAGES } from '../../src/lib/languages.js'
describe('coding language contracts', () => {
  it.each(CODING_LANGUAGES)('carries %s into a spoken coding follow-up', codingLanguage => {
    expect(answerRequirementBlock('show the snippet',{codingLanguage},{isFollowUp:true,parentType:'dsa'})).toContain(`LANGUAGE CONTRACT: Use ${codingLanguage}`)
  })
  it.each(['C++','C#','Ruby','Rust','Kotlin','Swift','C'])('recognizes explicit %s over the profile', language => {
    expect(answerRequirementBlock(`Implement a heap in ${language}`,{codingLanguage:'Python'},{questionType:'dsa'})).toContain(`LANGUAGE CONTRACT: Use ${language};`)
  })
  it('keeps the latest requirement authoritative during a multi-turn coding revision', () => {
    const block = answerRequirementBlock(
      'Change the requirement: return the minimum jumps, not whether it is reachable.',
      { codingLanguage: 'Python' },
      { isFollowUp: true, parentType: 'dsa' },
    )
    expect(block).toContain('LATEST explicit requirement replaces the old one')
    expect(block).toContain('apply the latest requested return type/behavior')
    expect(block).toContain('LANGUAGE CONTRACT: Use Python')
  })
})
