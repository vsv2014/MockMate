/**
 * Regression suite for the three confirmed interview-classifier defects.
 *
 * Each defect was reproduced against the pre-fix classifier before the fix landed;
 * the "before" behaviour recorded in each describe block is the observable proof
 * that the fix changes something (guards against a test that passes either way).
 *
 *  D1 — Coding-transform overmatch hijacked non-coding parents.
 *       "Now make it work offline." after a system-design parent was forced to
 *       `follow_up` with parent `dsa` (the forced-dsa fallback), silently moving a
 *       design thread into the coding playbook and stripping the design context.
 *
 *  D2 — Requirement changes mid-thread were not recognised as continuations.
 *       "Now add a test for the empty case." after a DSA parent degraded to
 *       `general`/`low`, dropping the parent's coding-language and résumé context.
 *
 *  D3 — One interrogative shape routed three ways.
 *       "How does X work?" produced `dsa` for hash map/linked list/binary search,
 *       `system_design` for Kafka/CDN/rate limiter/URL shortener/news feed and
 *       `technical` for Redis/DNS/TCP/cache/database/sharding/consensus — purely
 *       by keyword-list membership, not by question intent.
 */
import { describe, it, expect } from 'vitest'
import { classifyTurn, isCodingTransformFollowUp } from './interviewClassify.js'

const historyFor = text => [{ role: 'interviewer', text }]

const dsaParent = {
  lastClassification: { questionType: 'dsa', parentTopic: 'Given a jump array, determine whether the last index is reachable.' },
  conversationHistory: historyFor('Given a jump array, determine whether the last index is reachable.'),
}
const systemDesignParent = {
  lastClassification: { questionType: 'system_design', parentTopic: 'Design a URL shortener that handles 10k writes per second.' },
  conversationHistory: historyFor('Design a URL shortener that handles 10k writes per second.'),
}
const behavioralParent = {
  lastClassification: { questionType: 'behavioral', parentTopic: 'Tell me about a time you failed to meet a deadline.' },
  conversationHistory: historyFor('Tell me about a time you failed to meet a deadline.'),
}

describe('D1 — a bare "make it" is a requirement change, not a coding transform', () => {
  it.each([
    'Now make it work offline.',
    'Make it faster.',
    'Make it scalable.',
    'Make it more reliable.',
  ])('does not classify %s as a coding transform', question => {
    expect(isCodingTransformFollowUp(question)).toBe(false)
  })

  it.each([
    'Do it without a hash map.',
    'Rewrite the solution.',
    'Solve it again.',
    'Change the code to use two pointers.',
    'Optimize this code.',
    'Make the code in constant space.',
  ])('still recognises the real coding transform: %s', question => {
    expect(isCodingTransformFollowUp(question)).toBe(true)
  })

  it.each([
    'Now make it work offline.',
    'Make it faster.',
    'Make it scalable.',
  ])('keeps the system-design parent instead of forcing dsa: %s', question => {
    const c = classifyTurn({ question, ...systemDesignParent })
    expect(c.questionType).toBe('follow_up')
    expect(c.parentType).toBe('system_design')
    expect(c.playbookKey).toBe('follow_up')
  })

  it('keeps the dsa parent for genuine coding transforms', () => {
    for (const question of ['Do it without a hash map.', 'Now do it in Java.', 'Solve it in O(n) time.']) {
      const c = classifyTurn({ question, ...dsaParent })
      expect(c.questionType).toBe('follow_up')
      expect(c.parentType).toBe('dsa')
    }
  })

  it('a design refinement keeps design context needs, not coding-language needs', () => {
    const c = classifyTurn({ question: 'Now make it work offline.', ...systemDesignParent })
    expect(c.contextNeeds.codingLanguage).toBe(false)
    expect(c.contextNeeds.resume).toBe('short')
  })
})

describe('D2 — mid-thread requirement changes continue the open topic', () => {
  it.each([
    'Now add a test for the empty case.',
    'Add a test.',
    'Also handle duplicates.',
    'Now handle the empty array.',
    "Let's assume the array is sorted.",
    'Add an edge case for null input.',
  ])('keeps the dsa parent: %s', question => {
    const c = classifyTurn({ question, ...dsaParent })
    expect(c.questionType).toBe('follow_up')
    expect(c.parentType).toBe('dsa')
  })

  it.each([
    'Change the constraint: writes are now 100x reads.',
    'Now add rate limiting.',
    'Add caching to it.',
    "Let's assume 10 million users.",
    'Now handle the multi-region case.',
  ])('keeps the system-design parent: %s', question => {
    const c = classifyTurn({ question, ...systemDesignParent })
    expect(c.questionType).toBe('follow_up')
    expect(c.parentType).toBe('system_design')
  })

  it('a requirement change keeps the coding-language context of its parent', () => {
    const c = classifyTurn({ question: 'Now add a test for the empty case.', ...dsaParent })
    expect(c.contextNeeds.codingLanguage).toBe(true)
  })

  it('does not absorb a topic switch as a requirement change', () => {
    const c = classifyTurn({
      question: 'Forget that, tell me about your biggest challenge.',
      ...systemDesignParent,
    })
    expect(c.questionType).toBe('experience')
    expect(c.isFollowUp).toBe(false)
  })

  it('does not absorb an explicit new topic as a requirement change', () => {
    const c = classifyTurn({
      question: 'New question: what is a closure in JavaScript?',
      ...systemDesignParent,
    })
    expect(c.questionType).toBe('technical')
    expect(c.isFollowUp).toBe(false)
  })

  it('does not absorb a fresh coding request as a requirement change', () => {
    const c = classifyTurn({
      question: 'Give me Playwright JS code for Amazon where you search, scroll, select an item and add it to cart',
      profile: { targetRole: 'QA Automation Engineer' },
      lastClassification: { questionType: 'experience', parentTopic: 'Tell me about your QA work' },
      conversationHistory: historyFor('Tell me about your QA work'),
    })
    expect(c.questionType).toBe('coding')
    expect(c.contextNeeds.codingLanguage).toBe(true)
  })

  it('does not absorb a standalone question into the previous topic', () => {
    const c = classifyTurn({
      question: 'What is the salary band for this role?',
      ...systemDesignParent,
    })
    expect(c.isFollowUp).toBe(false)
  })
})

describe('D3 — one interrogative shape, one playbook', () => {
  it.each([
    'hash map',
    'linked list',
    'binary search',
    'binary tree',
    'graph',
    'recursion',
    'dynamic programming',
    'binary heap',
    'trie',
    'stack',
    'hash table',
    'array',
  ])('routes "How does %s work?" to the technical playbook', topic => {
    const c = classifyTurn({ question: `How does ${topic} work?` })
    expect(c.questionType).toBe('technical')
    expect(c.playbookKey).toBe('technical')
  })

  it.each([
    'Kafka',
    'CDN',
    'microservices',
    'rate limiter',
    'URL shortener',
    'news feed',
    'Redis',
    'garbage collection',
    'DNS',
    'TCP',
    'cache',
    'database',
    'message queue',
    'bloom filter',
    'load balancing',
    'sharding',
    'replication',
    'consensus',
    'event sourcing',
  ])('routes "How does %s work?" to the technical playbook', topic => {
    const c = classifyTurn({ question: `How does ${topic} work?` })
    expect(c.questionType).toBe('technical')
    expect(c.playbookKey).toBe('technical')
  })

  it('the whole concept family resolves to a single playbook', () => {
    const topics = [
      'hash map', 'linked list', 'binary search', 'Kafka', 'CDN', 'microservices',
      'rate limiter', 'URL shortener', 'news feed', 'Redis', 'DNS', 'TCP', 'cache',
      'database', 'message queue', 'sharding', 'consensus', 'event sourcing',
    ]
    const playbooks = new Set(topics.map(t => classifyTurn({ question: `How does ${t} work?` }).playbookKey))
    expect([...playbooks]).toEqual(['technical'])
  })

  it.each([
    'Design a URL shortener.',
    'How would you design a rate limiter?',
    'Design a news feed.',
    'How would you design a distributed cache?',
    'How would you scale the system?',
  ])('a design request still routes to system design: %s', question => {
    const c = classifyTurn({ question })
    expect(c.questionType).toBe('system_design')
    expect(c.playbookKey).toBe('system_design')
  })

  it.each([
    'Write TypeScript code for two sum.',
    'Implement a hash map in JavaScript.',
    'Solve two sum in Python.',
  ])('a code request still routes to coding: %s', question => {
    const c = classifyTurn({ question })
    expect(['coding', 'dsa']).toContain(c.questionType)
    expect(c.contextNeeds.codingLanguage).toBe(true)
  })

  it('a concept question does not hijack an open coding thread into a design thread', () => {
    const c = classifyTurn({
      question: 'How does a hash map work?',
      ...dsaParent,
    })
    // A named, different topic starts fresh — it must not be absorbed as a follow-up.
    expect(c.isFollowUp).toBe(false)
    expect(c.questionType).toBe('technical')
  })
})

describe('ambiguous questions resolve by role family and context', () => {
  it('"How would you prioritize these features?" is product_case for a PM', () => {
    const c = classifyTurn({ question: 'How would you prioritize these features?', profile: { targetRole: 'Product Manager' } })
    expect(c.questionType).toBe('product_case')
  })

  it('the same question stays general for a software engineer', () => {
    const c = classifyTurn({ question: 'How would you prioritize these features?', profile: { targetRole: 'Software Engineer' } })
    expect(c.questionType).toBe('general')
  })

  it('"How would you handle a customer who is about to churn?" is customer_scenario for a CSM', () => {
    const c = classifyTurn({ question: 'How would you handle a customer who is about to churn?', profile: { targetRole: 'Customer Success Manager' } })
    expect(c.questionType).toBe('customer_scenario')
  })

  it('the same question is not the customer playbook for a software engineer', () => {
    const c = classifyTurn({ question: 'How would you handle a customer who is about to churn?', profile: { targetRole: 'Software Engineer' } })
    expect(c.playbookKey).not.toBe('customer_scenario')
  })

  it('career screening questions are never technical', () => {
    for (const q of [
      'Why should we hire you?',
      'What is your salary expectation?',
      'Where do you see yourself in five years?',
      'What is your notice period?',
    ]) {
      const c = classifyTurn({ question: q })
      expect(c.playbookKey).not.toBe('technical')
      expect(c.questionType).not.toBe('dsa')
    }
  })
})
