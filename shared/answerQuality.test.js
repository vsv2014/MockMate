import { describe, expect, it } from 'vitest'
import { requiresImplementation, implementationIssue, showFullCodeDuringStream } from './answerQuality.js'
import { interviewAnswerPolicy } from '../backend/src/arch.js'

describe('ARCH interview completeness policy', () => {
  it.each(['concise','balanced','detailed'])('reserves implementation room for %s on either hint transport', style => {
    const policy=interviewAnswerPolicy({ question:'Find the minimum jumps to reach the last index',classification:{questionType:'dsa'},style,baseBudget:380 })
    expect(policy.requiresCode).toBe(true); expect(policy.maxTokens).toBeGreaterThanOrEqual(3600)
    expect(policy.directive).toContain('complete runnable fenced implementation')
  })
  it.each([
    ['show the snippet',{isFollowUp:true,parentType:'dsa'},true],
    ['write console',{isFollowUp:true,parentType:'coding'},true],
    ['What is its time complexity?',{isFollowUp:true,parentType:'dsa'},false],
    ['Explain only the approach',{questionType:'dsa'},false],
    ['Find subarray sum, without code',{questionType:'dsa'},false],
    ['What is dynamic programming?',{questionType:'dsa'},false],
    ['In one short sentence, what does a hash map do?',{questionType:'dsa'},false],
    ['Briefly explain what a hash map does.',{questionType:'dsa'},false],
    ['How does a binary heap work?',{questionType:'dsa'},false],
    ['Implement a hash map in JavaScript',{questionType:'dsa'},true],
    ['Write code for a hash map',{questionType:'dsa'},true],
    ['Design a RAG pipeline',{questionType:'system_design'},false],
    ['Tell me about your project',{questionType:'experience'},false],
  ])('classifies implementation requirement: %s', (q,c,expected) => expect(requiresImplementation(q,c)).toBe(expected))
  it('does not reject the Ready Room conceptual smoke probe for missing code', () => {
    const question = 'In one short sentence, what does a hash map do?'
    const policy = interviewAnswerPolicy({ question, classification: { questionType: 'dsa' }, baseBudget: 380 })
    expect(policy.requiresCode).toBe(false)
    expect(implementationIssue('A hash map stores key-value pairs and supports fast lookup by key.', policy.requiresCode)).toBeNull()
  })
  it('does not override Coach mode or small conversational budgets', () => {
    expect(requiresImplementation('Implement a heap',{questionType:'dsa'},'coach')).toBe(false)
    expect(interviewAnswerPolicy({question:'What is cloud computing?',classification:{questionType:'technical'},baseBudget:380}).maxTokens).toBe(380)
  })
  it('detects absent/unfinished code without claiming correctness of a closed block', () => {
    expect(implementationIssue('Use a hashmap',true)).toBe('code_missing')
    expect(implementationIssue('```ts\nfunction f() {',true)).toBe('code_unfinished')
    expect(implementationIssue('```ts\n```',true)).toBe('code_missing')
    expect(implementationIssue('```ts\nfunction f() { return 1 }\n```',true)).toBeNull()
    expect(implementationIssue('Explanation only',false)).toBeNull()
    expect(showFullCodeDuringStream('Approach\n```typescript\nfunction f()')).toBe(true)
  })
})

it('does not count a Mermaid diagram as a requested code implementation', () => {
  const diagram = '```mermaid\nflowchart TD\n  A --> B\n```'
  expect(implementationIssue(diagram, true)).toBe('code_missing')
  expect(implementationIssue(`${diagram}\n\n\`\`\`js\nfunction f() { return 1 }\n\`\`\``, true)).toBeNull()
})

 describe('ARCH diagram requests', () => {
  it.each(['draw that', 'show the architecture diagram', 'visualize the RAG pipeline'])('provides a renderable diagram contract for %s', question => {
    const policy = interviewAnswerPolicy({question,classification:{isFollowUp:true,parentType:'system_design'},baseBudget:380})
    expect(policy.requiresDiagram).toBe(true)
    expect(policy.directive).toContain('fenced mermaid')
    expect(policy.maxTokens).toBeGreaterThanOrEqual(3600)
  })
  it('respects no-diagram and coach requests', () => {
    expect(interviewAnswerPolicy({question:'Explain without a diagram',classification:{questionType:'system_design'},baseBudget:380}).requiresDiagram).toBe(false)
    expect(interviewAnswerPolicy({question:'draw that',mode:'coach',classification:{questionType:'system_design'},baseBudget:380}).requiresDiagram).toBe(false)
  })
})

describe('implementation gate: explicit requirements (pilot expansion 2027-01-01)', () => {
  it.each([
    ["Don't write code — just tell me the approach for Dijkstra's algorithm.", { questionType: 'coding' }, false],
    ['Just tell me the code for binary search.', { questionType: 'coding' }, true],
    ['Write SQL to find the second-highest salary per department.', { questionType: 'system_design' }, true],
    ['Explain SQL joins.', { questionType: 'system_design' }, false],
    ['Now do it in O(1) space.', { questionType: 'follow_up', isFollowUp: true, parentType: 'dsa' }, true],
    ['Can you optimize it?', { questionType: 'follow_up', isFollowUp: true, parentType: 'coding' }, true],
    ['Can you do that?', { questionType: 'follow_up', isFollowUp: true, parentType: 'coding' }, true],
    ['Why is that O(n^2)?', { questionType: 'follow_up', isFollowUp: true, parentType: 'dsa' }, false],
    ['And then what happened?', { questionType: 'follow_up', isFollowUp: true, parentType: 'behavioral' }, false],
    ['Mujhe samjhao backtracking kya hota hai.', { questionType: 'dsa' }, false],
    ['समझाइए कि binary search कैसे काम करता है।', { questionType: 'dsa' }, false],
    ['Find the bug in this code.', { questionType: 'screen_code' }, true],
    ["What's wrong with this code?", { questionType: 'screen_code' }, false],
  ])('classifies implementation requirement: %s', (q, c, expected) => expect(requiresImplementation(q, c)).toBe(expected))
})
