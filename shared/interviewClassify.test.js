import { describe, it, expect } from 'vitest'
import { classifyTurn, inferRoleFamily, contextNeedsFor, shouldRetrieveDocs, isLogisticalCheck } from './interviewClassify.js'

describe('inferRoleFamily', () => {
  it('detects product from targetRole', () => {
    expect(inferRoleFamily({ targetRole: 'Senior Product Manager' })).toBe('product')
  })
  it('detects sales', () => {
    expect(inferRoleFamily({ targetRole: 'Account Executive' })).toBe('sales')
  })
  it('unknown when empty', () => {
    expect(inferRoleFamily({})).toBe('unknown')
  })
  it('routes program/project managers to program_management (regression: was emitting a family no consumer tested)', () => {
    expect(inferRoleFamily({ targetRole: 'Technical Program Manager' })).toBe('program_management')
    expect(inferRoleFamily({ targetRole: 'Scrum Master' })).toBe('program_management')
    expect(inferRoleFamily({ targetRole: 'IT Project Manager' })).toBe('program_management')
  })
  it('program managers asked a process question reach the operations_process playbook', () => {
    const c = classifyTurn({
      question: 'How would you improve the process for handling production incidents across teams?',
      profile: { targetRole: 'Technical Program Manager' },
    })
    expect(c.playbookKey).toBe('operations_process')
  })
})

describe('classifyTurn P0 experience vs technical', () => {
  const qs = [
    'What do you do in your current role?',
    'What are your strengths?',
    'What are your weaknesses?',
    'Tell me about yourself.',
    'Tell me about your experience.',
    'What did you personally build?',
    'What was your biggest challenge?',
    'Tell me about a production incident.',
    'Why are you looking for a change?',
  ]
  for (const q of qs) {
    it(`does not route to technical: ${q}`, () => {
      const c = classifyTurn({ question: q })
      expect(c.playbookKey).not.toBe('technical')
      expect(['intro', 'experience', 'behavioral', 'project_walkthrough']).toContain(c.playbookKey)
    })
  }

  it('pure concept still technical', () => {
    expect(classifyTurn({ question: 'What is the CAP theorem?' }).playbookKey).toBe('technical')
  })

  it('assignment-at-company is project walkthrough, not technical', () => {
    const c = classifyTurn({ question: 'what is the assignment you did in optra' })
    expect(c.questionType).toBe('project_walkthrough')
    expect(c.contextNeeds.rag).toBe(true)
    expect(shouldRetrieveDocs(c)).toBe(true)
  })

  it('routes a coding request in the middle of a QA interview to coding', () => {
    const c = classifyTurn({
      question: 'Give me Playwright JS code for Amazon where you search, scroll, select an item and add it to cart',
      profile: { targetRole: 'QA Automation Engineer' },
      lastClassification: { questionType: 'experience', parentTopic: 'Tell me about your QA work' },
      conversationHistory: [{ role: 'interviewer', text: 'Tell me about your QA work' }],
    })
    expect(c.questionType).toBe('coding')
    expect(c.playbookKey).toBe('dsa')
    expect(c.contextNeeds.codingLanguage).toBe(true)
  })
})

describe('contextNeedsFor (soft advisory)', () => {
  it('system_design keeps soft resume fact card + unrestricted RAG', () => {
    const n = contextNeedsFor('system_design')
    expect(n.resume).toBe('short')
    expect(n.rag).toBe(true)
    expect(n.ragTypes).toBe(null)
    expect(shouldRetrieveDocs({ contextNeeds: n })).toBe(true)
  })
  it('full resume for behavioral', () => {
    expect(contextNeedsFor('behavioral').resume).toBe('full')
    expect(shouldRetrieveDocs({ contextNeeds: contextNeedsFor('behavioral') })).toBe(true)
  })
  it('dsa keeps soft fact card + coding language; no type veto', () => {
    const n = contextNeedsFor('dsa')
    expect(n.resume).toBe('short')
    expect(n.ragTypes).toBe(null)
    expect(n.codingLanguage).toBe(true)
    expect(shouldRetrieveDocs({ contextNeeds: n })).toBe(true)
  })
  it('shouldRetrieveDocs never hard-blocks', () => {
    expect(shouldRetrieveDocs({ contextNeeds: { rag: false } })).toBe(true)
    expect(shouldRetrieveDocs(null)).toBe(true)
  })
})

describe('long Live technical interview benchmark — short turns', () => {
  const dsaRoot = {
    questionType: 'dsa',
    question: 'Given a jump array, determine whether the last index is reachable.',
    parentTopic: 'Given a jump array, determine whether the last index is reachable.',
  }
  const history = [{ role: 'interviewer', text: dsaRoot.question }]

  it.each([
    'Hello.',
    'Okay.',
    'Yes. Yes. Yeah.',
    'Good enough.',
    'Absolutely.',
    'Give me one minute.',
    "I'll come back in a minute.",
    'Can you hear me okay?',
    'Sorry, my mic was muted, one second.',
    'Um, can you see my screen?',
    'Hello? Are you there?',
    'Thanks, one moment please',
    'Right, can you hear me now?',
  ])('suppresses clear non-questions without paid model generation: %s', utterance => {
    expect(isLogisticalCheck(utterance)).toBe(true)
  })

  // Meeting mechanics arrive wrapped in hesitation and politeness, and an anchored-only pattern
  // let those through to a paid model call (2 misses in evals/pilot: "Can you hear me okay?",
  // "Sorry, my mic was muted, one second."). Coverage without abandoning the anchors: the lead is
  // a bounded literal filler sequence and the tail a bounded literal acknowledgement, so a real
  // request still cannot hide behind them (asserted in the block below).
  it.each([
    'Can you hear me okay?',
    'Sorry, my mic was muted, one second.',
    'Sorry, can you hear me?',
    'Um, are you able to hear me now?',
    'Hey — is my screen visible, alright?',
    "I'm on mute.",
    "Sorry, you're on mute",
    'Oops, give me a sec.',
    'Okay, sounds good.',
    'Right, got it, thanks!',
  ])('suppresses wrapped meeting mechanics: %s', utterance => {
    expect(isLogisticalCheck(utterance)).toBe(true)
  })

  it.each([
    'Okay, can you write the code?',
    'Can you print the result?',
    'Write console.',
    'I want jump count.',
    'How many jumps do we need?',
    'Can you hear me from the other service?',
    'Sorry, can you write the code?',
    'Um, what is binary search?',
    'Sorry, my mic was muted, can you write the code?',
    'Can you hear me explain your caching design?',
    'Sorry to interrupt — walk me through your test strategy.',
    'One of the services kept dropping connections, how would you debug it?',
    'Okay, so what would you change about the schema and why?',
    'Sorry, one second — actually, explain the tradeoff first.',
  ])('does not discard actionable speech because of a greeting/short length: %s', utterance => {
    expect(isLogisticalCheck(utterance)).toBe(false)
  })

  it.each([
    'console',
    'write console',
    'paste the code',
    'code it',
    'I want jump count',
    'minimum number of jumps needed',
    'instead of boolean, return a count',
  ])('retains the active coding parent for terse instructions: %s', question => {
    const c = classifyTurn({ question, lastClassification: dsaRoot, conversationHistory: history })
    expect(c.questionType).toBe('follow_up')
    expect(c.parentType).toBe('dsa')
    expect(c.playbookKey).toBe('follow_up')
  })

  it('a named binary-search question starts a new DSA problem instead of repeating Jump Game', () => {
    const c = classifyTurn({
      question: 'How exactly do you perform binary search in a sorted array?',
      lastClassification: dsaRoot,
      conversationHistory: history,
    })
    expect(c.questionType).toBe('dsa')
    expect(c.isFollowUp).toBe(false)
  })
})


describe('classifier ambiguity and changing requirements', () => {
  const technicalParent = {
    questionType: 'system_design',
    parentTopic: 'Design a dispatch service',
  }
  const technicalHistory = [{ role: 'interviewer', text: 'Design a dispatch service' }]

  it.each([
    'Can you hear me okay?',
    'Sorry, my mic was muted, one second.',
  ])('suppresses conversational mechanics without suppressing a real request: %s', question => {
    expect(isLogisticalCheck(question)).toBe(true)
    expect(isLogisticalCheck('Okay, can you write the code?')).toBe(false)
  })

  it.each([
    'Can you explain the difference between a stack and a queue?',
    'Why is Docker different from a virtual machine?',
  ])('treats a newly named concept as standalone instead of an anaphoric follow-up: %s', question => {
    const result = classifyTurn({
      question,
      lastClassification: technicalParent,
      conversationHistory: technicalHistory,
    })
    expect(result.questionType).toBe('technical')
    expect(result.isFollowUp).toBe(false)
    expect(result.playbookKey).toBe('technical')
  })

  it('keeps explicit references to the current parent as follow-ups', () => {
    const result = classifyTurn({
      question: 'Can you explain that in simpler terms?',
      lastClassification: { ...technicalParent, questionType: 'technical' },
      conversationHistory: technicalHistory,
    })
    expect(result.questionType).toBe('follow_up')
    expect(result.parentType).toBe('technical')
  })

  it('starts a new coding problem when the new task names its own requirements', () => {
    const result = classifyTurn({
      question: 'Write a function to find the minimum number of jumps in a new array problem.',
      lastClassification: {
        questionType: 'dsa',
        parentTopic: 'Given a jump array, determine whether the last index is reachable.',
      },
      conversationHistory: [{ role: 'interviewer', text: 'Given a jump array, determine whether the last index is reachable.' }],
    })
    expect(result.questionType).toBe('coding')
    expect(result.isFollowUp).toBe(false)
    expect(result.parentType).toBeNull()
  })

  it('retains a same-problem requirement revision as a coding follow-up', () => {
    const result = classifyTurn({
      question: 'Change the requirement: return the minimum jumps, not whether it is reachable.',
      lastClassification: {
        questionType: 'dsa',
        parentTopic: 'Given a jump array, determine whether the last index is reachable.',
      },
      conversationHistory: [{ role: 'interviewer', text: 'Given a jump array, determine whether the last index is reachable.' }],
    })
    expect(result.questionType).toBe('follow_up')
    expect(result.parentType).toBe('dsa')
    expect(result.isFollowUp).toBe(true)
  })

  it('uses behavioral guidance for a workplace scenario outside an HR role', () => {
    const result = classifyTurn({
      question: 'An employee keeps missing deadlines and the team is upset. How do you handle it?',
      profile: { targetRole: 'Software Engineer' },
    })
    expect(result.questionType).toBe('behavioral')
    expect(result.playbookKey).toBe('behavioral')
  })

  it('keeps the people-operations playbook for an HR target role', () => {
    const result = classifyTurn({
      question: 'An employee keeps missing deadlines and the team is upset. How do you handle it?',
      profile: { targetRole: 'HR Manager' },
    })
    expect(result.questionType).toBe('situational')
    expect(result.playbookKey).toBe('hr_situational')
  })
})

describe('customer-success/support playbook routing', () => {
  it('selects the customer scenario for a CSM renewal question', () => {
    const result = classifyTurn({ question: 'How would you handle a renewal when the customer is considering churn?', profile: { targetRole: 'Customer Success Manager' } })
    expect(result.questionType).toBe('customer_scenario')
    expect(result.playbookKey).toBe('customer_scenario')
  })
  it('keeps software questions out of the customer playbook', () => {
    const result = classifyTurn({ question: 'Implement binary search.', profile: { targetRole: 'Customer Support Engineer' } })
    expect(result.playbookKey).not.toBe('customer_scenario')
  })
})

describe('changing multi-turn requirements', () => {
  const eng = { targetRole: 'Software Engineer' }
  const codingParent = classifyTurn({
    question: 'Write a function to find the maximum product subarray in Python', profile: eng,
  })

  it('keeps a no-code requirement change on the coding thread as a follow-up', () => {
    const result = classifyTurn({
      question: 'Actually, just explain the approach, no code',
      profile: eng, lastClassification: codingParent,
    })
    expect(result.questionType).toBe('follow_up')
    expect(result.isFollowUp).toBe(true)
    expect(result.parentType).toBe('coding')
  })

  it('does not treat a standalone no-code ask as a follow-up', () => {
    const result = classifyTurn({ question: 'Just explain binary search, no code', profile: eng })
    expect(result.isFollowUp).toBe(false)
  })

  it('keeps language switches and return-type changes as coding follow-ups', () => {
    const switched = classifyTurn({
      question: 'Now write it in JavaScript instead', profile: eng, lastClassification: codingParent,
    })
    expect(switched).toMatchObject({ questionType: 'follow_up', parentType: 'coding' })
    const dsaParent = classifyTurn({ question: 'Reverse a linked list in Python', profile: eng })
    const go = classifyTurn({
      question: 'Can you do that in Go?', profile: eng, lastClassification: dsaParent,
    })
    expect(go).toMatchObject({ questionType: 'follow_up', parentType: 'dsa' })
    const gridParent = classifyTurn({ question: 'Write code to check if a path exists in a grid', profile: eng })
    const counted = classifyTurn({
      question: 'Make it return the count instead', profile: eng, lastClassification: gridParent,
    })
    expect(counted).toMatchObject({ questionType: 'follow_up', parentType: 'coding' })
  })

  it('routes deadline-management probes to behavioral for non-HR profiles', () => {
    const result = classifyTurn({
      question: 'An employee keeps missing deadlines and the team is upset. How do you handle it?',
      profile: { targetRole: 'Backend Engineer' },
    })
    expect(result.questionType).toBe('behavioral')
    expect(result.playbookKey).toBe('behavioral')
  })
})

describe('pilot expansion regressions (2027-01-01)', () => {
  const eng = { targetRole: 'Backend Engineer' }
  const pm = { targetRole: 'Product Manager' }

  it('routes hypothetical people-scenarios ending in "What do you do?" to behavioral, not experience', () => {
    expect(classifyTurn({ question: 'A teammate keeps underperforming and others complain. What do you do?', profile: eng }).questionType).toBe('behavioral')
    expect(classifyTurn({ question: 'An employee underperforms but is well-liked. What do you do?', profile: eng }).questionType).toBe('behavioral')
    // Standalone job-history phrasing stays experience.
    expect(classifyTurn({ question: 'What do you do?', profile: eng }).questionType).toBe('experience')
  })

  it('routes first-person tech experience to experience even when a system-design keyword is present', () => {
    expect(classifyTurn({ question: 'Tell me about your experience with Kafka.', profile: eng }).questionType).toBe('experience')
    expect(classifyTurn({ question: 'How did you use Redis at FleetPulse?', profile: eng }).questionType).toBe('experience')
  })

  it('routes "what happens when X fails" knowledge questions to technical, not system_design', () => {
    expect(classifyTurn({ question: 'What happens when a Kafka partition leader fails?', profile: eng }).questionType).toBe('technical')
  })

  it('routes "how would you measure success" to product_case for product profiles', () => {
    expect(classifyTurn({ question: 'How would you measure success for a new feature?', profile: pm }).questionType).toBe('product_case')
  })

  it('treats polite pause phrasings as logistical, actionable asks as not', () => {
    expect(isLogisticalCheck('Sorry, just one minute')).toBe(true)
    expect(isLogisticalCheck('Just a minute')).toBe(true)
    expect(isLogisticalCheck('Sorry, just one minute, can you write the code?')).toBe(false)
  })
})
