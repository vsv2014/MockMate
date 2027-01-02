import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { buildHintUserContext, hintAnswerStyle, pickPlaybook, packCandidateContext, analyzeScreen, answerRequirementBlock, automaticHintProvider, isFrugalRetryable, frugalRetryDelayMs, FRUGAL_MAX_TOKENS, hasOnlineCompilerHarness, isLogisticalCheck, streamHint } from './interview.js'
import { classifyTurn } from '../../shared/interviewClassify.js'
import { glanceLayers } from '../../shared/hintLayers.js'

describe('screen analysis fast-path', () => {
  it('does not call a second model when the selected language and runnable code are already correct', async () => {
    let repairCalls = 0
    const out = await analyzeScreen({
      imageBase64: 'aaaa', language: 'Python',
      _visionCall: async () => JSON.stringify({
        contentType: 'coding', screenFamily: 'screen_code', detectedText: 'Print hello',
        language: 'Python', code: 'print("hello")', runnableCode: 'print("hello")',
        keyPoints: [], approach: [], edgeCases: [], fullAnswer: 'Print hello.',
      }),
      _textCall: async () => { repairCalls++; throw new Error('Unexpected repair model call') },
    })
    expect(out.language).toBe('Python')
    expect(repairCalls).toBe(0)
  })
})

describe('screen coding repair bounds', () => {
  const task = { contentType: 'coding', screenFamily: 'screen_code', detectedText: 'Return the larger of two numbers' }
  const python = { ...task, language: 'Python', code: 'def higher(a, b):\n    return max(a, b)', runnableCode: 'print(max(1, 2))' }
  const javascript = { ...task, language: 'JavaScript', code: 'function higher(a, b) { return Math.max(a, b); }', runnableCode: 'console.log(Math.max(1, 2));' }

  it('fails a selected language mismatch after one text repair of malformed vision output', async () => {
    const vision = vi.fn(async () => 'The coding solution was returned as prose.')
    const repair = vi.fn(async () => JSON.stringify(python))
    await expect(analyzeScreen({ imageBase64: 'aaaa', language: 'JavaScript', _visionCall: vision, _textCall: repair }))
      .rejects.toMatchObject({ code: 'SCREEN_LANGUAGE_MISMATCH' })
    expect(vision).toHaveBeenCalledOnce()
    expect(repair).toHaveBeenCalledOnce()
  })

  it('includes the selected language and runnable-code requirements in a single JSON repair', async () => {
    const repair = vi.fn(async ({ prompt }) => JSON.stringify(
      prompt.includes('explicitly selected JavaScript') && prompt.includes('runnableCode') ? javascript : python,
    ))
    const answer = await analyzeScreen({
      imageBase64: 'aaaa', language: 'JavaScript', _visionCall: async () => 'Prose instead of the schema.', _textCall: repair,
    })
    expect(answer).toMatchObject(javascript)
    expect(repair).toHaveBeenCalledOnce()
  })

  it('fails a repair that still lacks a runnable example', async () => {
    const incomplete = { ...javascript, runnableCode: javascript.code }
    const repair = vi.fn(async () => JSON.stringify(incomplete))
    await expect(analyzeScreen({
      imageBase64: 'aaaa', language: 'JavaScript', _visionCall: async () => JSON.stringify(incomplete), _textCall: repair,
    })).rejects.toMatchObject({ code: 'SCREEN_CODE_INCOMPLETE' })
    expect(repair).toHaveBeenCalledOnce()
  })

  it('preserves the fast path for a selected language alias', async () => {
    const repair = vi.fn(async () => JSON.stringify(javascript))
    const answer = await analyzeScreen({
      imageBase64: 'aaaa', language: 'JavaScript', _visionCall: async () => JSON.stringify({ ...javascript, language: 'JS' }), _textCall: repair,
    })
    expect(answer).toMatchObject(javascript)
    expect(repair).not.toHaveBeenCalled()
  })

  it('never discards evidence of a mismatched fence by relabeling it', async () => {
    const mislabeled = { ...javascript, code: `\`\`\`python\n${python.code}\n\`\`\`` }
    const repair = vi.fn(async () => JSON.stringify(mislabeled))
    await expect(analyzeScreen({
      imageBase64: 'aaaa', language: 'JavaScript', _visionCall: async () => JSON.stringify(mislabeled), _textCall: repair,
    })).rejects.toMatchObject({ code: 'SCREEN_LANGUAGE_MISMATCH' })
    expect(repair).toHaveBeenCalledOnce()
  })

  it('does not start repair if the analysis was cancelled during the vision call', async () => {
    const controller = new AbortController()
    const repair = vi.fn(async () => JSON.stringify(javascript))
    await expect(analyzeScreen({
      imageBase64: 'aaaa', signal: controller.signal,
      _visionCall: async () => { controller.abort(); return 'Unstructured vision result.' }, _textCall: repair,
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(repair).not.toHaveBeenCalled()
  })

  it('discards a mock repair that returns after cancellation', async () => {
    const controller = new AbortController()
    const repair = vi.fn(async () => { controller.abort(); return JSON.stringify(javascript) })
    await expect(analyzeScreen({
      imageBase64: 'aaaa', language: 'JavaScript', signal: controller.signal,
      _visionCall: async () => JSON.stringify(python), _textCall: repair,
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(repair).toHaveBeenCalledOnce()
    expect(repair.mock.calls[0][0].signal).toBe(controller.signal)
  })

  it('does not accept a coding repair that changes the output to prose-only analysis', async () => {
    const repair = vi.fn(async () => JSON.stringify({ contentType: 'other', fullAnswer: 'Use the larger number.' }))
    await expect(analyzeScreen({
      imageBase64: 'aaaa', language: 'JavaScript', _visionCall: async () => JSON.stringify(python), _textCall: repair,
    })).rejects.toMatchObject({ code: 'SCREEN_OUTPUT_INVALID' })
    expect(repair).toHaveBeenCalledOnce()
  })

  it('keeps a recognized language from a repair when no language was selected', async () => {
    const repair = vi.fn(async () => JSON.stringify(javascript))
    const answer = await analyzeScreen({ imageBase64: 'aaaa', _visionCall: async () => 'JavaScript solution in prose.', _textCall: repair })
    expect(answer).toMatchObject(javascript)
    expect(repair).toHaveBeenCalledOnce()
  })
})

describe('current-turn output and evidence contracts', () => {
  it('keeps every explicit part of a question in the answer contract', () => {
    expect(answerRequirementBlock('Explain the queue, compare it to a stack, and give one example.'))
      .toMatch(/address every explicit part/i)
  })

  it('requires code and prefers the JD language when unspecified', () => {
    const out = answerRequirementBlock(
      'Can you write an asynchronous API test with five concurrent requests?',
      { jobDescription: 'Required: JavaScript async/await and Playwright' },
    )
    expect(out).toMatch(/complete runnable code/i)
    expect(out).toMatch(/prefer JavaScript/i)
    expect(out).toMatch(/JD describes desired skills/i)
  })

  it('honors an explicitly requested language', () => {
    const out = answerRequirementBlock('Write the function in Python', { jobDescription: 'JavaScript' })
    expect(out).toMatch(/Use Python/i)
    expect(out).not.toMatch(/prefer JavaScript/i)
  })

  it.each(['Can we go over how this function works?', 'What does vertex C store in this graph?'])('keeps the selected language when the question mentions an ambiguous word: %s', question => {
    const out = answerRequirementBlock(question, { codingLanguage: 'Python' }, { questionType: 'coding' })
    expect(out).toMatch(/Use Python/)
    expect(out).not.toMatch(/Use (go|c);/i)
  })

  it.each(['Go', 'C'])('honors an explicit request for %s', language => {
    expect(answerRequirementBlock(`Write the function in ${language}`, { codingLanguage: 'Python' }, { questionType: 'coding' }))
      .toContain(`Use ${language};`)
  })

  it.each(['Write the function in pseudocode only', 'Explain the algorithm without code'])('respects a request for an explanation or pseudocode: %s', question => {
    const out = answerRequirementBlock(question, { codingLanguage: 'Python' }, { questionType: 'coding' })
    expect(out).not.toMatch(/complete runnable code/i)
    expect(out).not.toMatch(/Use Python;/)
  })

  it('forbids invented experience and stale-topic carry-over', () => {
    const out = answerRequirementBlock('How many years did you use Cypress?', {})
    expect(out).toMatch(/Never invent years of experience/i)
    expect(out).toMatch(/current question is authoritative/i)
    expect(out).toMatch(/resume does not explicitly prove/i)
  })

  it.each([
    'Am I audible now?',
    'Can you hear me?',
    'Is my screen visible to you?',
    'Can you see it?',
  ])('recognizes logistical checks without invoking an answer model: %s', async question => {
    expect(isLogisticalCheck(question)).toBe(true)
    const out = await streamHint({ question, autoSkip: true }, {})
    expect(out).toMatchObject({ skipped: true, reason: 'logistical_check' })
  })

  it('does not classify a technical visibility question as logistics', () => {
    expect(isLogisticalCheck('How do you wait until an element is visible in Playwright?')).toBe(false)
  })
})

describe('real-time follow-up output contracts', () => {
  const coding = { questionType: 'follow_up', isFollowUp: true, parentType: 'dsa' }

  it.each(['console', 'write console', 'Can you code it?', 'paste the code'])('requires code first for terse coding requests: %s', question => {
    const block = answerRequirementBlock(question, {}, coding)
    expect(block).toMatch(/complete runnable code/i)
    expect(block).toMatch(/latest requested return type/i)
  })

  it('answers the concrete print request instead of defining console', () => {
    const block = answerRequirementBlock('write console', {}, coding)
    expect(block).toMatch(/literal executable call/i)
    expect(block).toMatch(/console\.log/i)
  })

  it('keeps latest correction authoritative, even when the old screenshot still shows a boolean exercise', () => {
    const block = answerRequirementBlock('I want jump count, not true or false', {}, coding)
    expect(block).toMatch(/minimum jump count/i)
    expect(block).toMatch(/LATEST explicit requirement/i)
    expect(block).toMatch(/Never echo a suggested numeric result/i)
  })

  it('does not require code for a non-coding standalone acknowledgement', () => {
    const block = answerRequirementBlock('Okay', {}, { questionType: 'general', isFollowUp: false })
    expect(block).not.toMatch(/complete runnable code/i)
  })

  it.each(['Hello.', 'Yes. Yes. Yeah.', 'Good enough.', 'Give me one minute.'])('returns skip before LLM for clear acknowledgments: %s', async question => {
    const out = await streamHint({ question, autoSkip: true }, {})
    expect(out).toMatchObject({ skipped: true, reason: 'logistical_check' })
  })
})

describe('online compiler harness detection', () => {
  it.each([
    ['JavaScript', 'function solve(a) { return a.length }\nconsole.log(solve([1, 2]))'],
    ['Python', 'def solve(a): return len(a)\nprint(solve([1, 2]))'],
    ['Java', 'public class Main { public static void main(String[] a) { System.out.println(2); } }'],
    ['C++', '#include <iostream>\nint main() { std::cout << 2; }'],
    ['Go', 'package main\nimport "fmt"\nfunc main() { fmt.Println(2) }'],
    ['C#', 'class Program { static void Main() { Console.WriteLine(2); } }'],
    ['Ruby', 'def solve(a) a.length end\nputs solve([1,2])'],
    ['C', '#include <stdio.h>\nint main(void) { printf("%d", 2); }'],
    ['Rust', 'fn main() { println!("{}", 2); }'],
    ['Kotlin', 'fun main() { println(2) }'],
    ['Swift', 'print(2)'],
  ])('accepts a standalone %s example', (language, code) => {
    expect(hasOnlineCompilerHarness(code, language)).toBe(true)
  })

  it('rejects a function-only JavaScript answer with no printed invocation', () => {
    expect(hasOnlineCompilerHarness('function solve(a) { return a.length }', 'JavaScript')).toBe(false)
  })

  it.each(['C', 'Rust', 'Kotlin', 'Swift'])('requires more than arbitrary non-empty output for %s', language => {
    expect(hasOnlineCompilerHarness('compute a result', language)).toBe(false)
  })
})

describe('pickPlaybook (question classification)', () => {
  const cases = [
    ['explain temporal dead zone in JavaScript', 'technical'],
    ['what is the difference between let and const', 'technical'],
    ['reverse a linked list', 'dsa'],
    ['find the longest substring without repeating characters', 'dsa'],
    ['design a URL shortener', 'system_design'],
    ['design IRCTC train booking system', 'system_design'],
    ['how would you design a train reservation system', 'system_design'],
    ['system design for a ticket booking platform', 'system_design'],
    ['tell me about a time you had a conflict', 'behavioral'],
    ['walk me through your most challenging project', 'project_walkthrough'],
    ['why do you want to work here', 'company'],
    ['tell me about yourself', 'intro'],
    ['what do you do in your current role?', 'experience'],
    ['what are your strengths?', 'experience'],
    ['what are your weaknesses?', 'experience'],
    ['why are you looking for a change?', 'experience'],
    ['what did you personally build?', 'experience'],
    ['tell me about a production incident', 'experience'],
  ]
  for (const [q, key] of cases) {
    it(`"${q}" → ${key}`, () => expect(pickPlaybook(q).key).toBe(key))
  }
  it('falls back to general for unclassifiable input', () => {
    expect(pickPlaybook('so anyway').key).toBe('general')
  })
})

describe('manual screen capture precedence', () => {
  it('does not send the previous spoken question unless the caller explicitly opts in', async () => {
    let capturedPrompt = ''
    let capturedDetail = ''
    const analysis = await analyzeScreen({
      imageBase64: 'aaaa',
      spokenQuestion: 'previous OCR question that must not hijack the new screen',
      _visionCall: async ({ prompt, detail }) => {
        capturedPrompt = prompt
        capturedDetail = detail
        return JSON.stringify({
          contentType: 'other', screenFamily: 'screen_text', detectedText: 'new visible QA question',
          keyPoints: ['answer'], fullAnswer: 'new answer', code: null, approach: [], edgeCases: [],
        })
      },
    })
    expect(capturedPrompt).not.toContain('previous OCR question')
    expect(capturedPrompt).toContain('answer THAT visible question directly')
    expect(capturedDetail).toBe('auto')
    expect(analysis.detectedText).toBe('new visible QA question')
  })

  it('allows matched spoken context only through an explicit opt-in', async () => {
    let capturedPrompt = ''
    await analyzeScreen({
      imageBase64: 'aaaa',
      spokenQuestion: 'explain this visible diagram',
      useSpokenContext: true,
      _visionCall: async ({ prompt }) => {
        capturedPrompt = prompt
        return JSON.stringify({ contentType: 'system_design', detectedText: 'diagram', keyPoints: [], fullAnswer: 'answer' })
      },
    })
    expect(capturedPrompt).toContain('explain this visible diagram')
    expect(capturedPrompt).toContain('secondary evidence only')
  })

  it('merges a confirmed second screenshot into one complete question', async () => {
    let capturedPrompt = ''
    const out = await analyzeScreen({
      imageBase64: 'bbbb',
      previousScreen: {
        screenContextId: 'sc_first',
        detectedText: 'Write an asynchronous test that sends requests',
        contentType: 'coding',
      },
      _visionCall: async ({ prompt }) => {
        capturedPrompt = prompt
        return JSON.stringify({
          contentType: 'coding', screenFamily: 'screen_code', isContinuation: true,
          detectedText: 'Write an asynchronous test that sends requests with at most five concurrent requests',
          language: 'Python', code: 'async def run():\n    return 5', runnableCode: 'async def run():\n    return 5\nprint(run())', approach: ['semaphore'], edgeCases: [],
          keyPoints: [], fullAnswer: 'Use a semaphore capped at five.',
        })
      },
    })
    expect(capturedPrompt).toContain('POSSIBLE PREVIOUS SCREENSHOT')
    expect(capturedPrompt).toContain('Write an asynchronous test that sends requests')
    expect(out.isContinuation).toBe(true)
    expect(out.continuationOf).toBe('sc_first')
    expect(out.detectedText).toMatch(/five concurrent/i)
  })

  it('cannot claim continuation when no previous screenshot was supplied', async () => {
    const out = await analyzeScreen({
      imageBase64: 'cccc',
      _visionCall: async () => JSON.stringify({
        contentType: 'other', screenFamily: 'screen_text', isContinuation: true,
        detectedText: 'Independent question', keyPoints: [], fullAnswer: 'Independent answer',
      }),
    })
    expect(out.isContinuation).toBe(false)
    expect(out.continuationOf).toBeUndefined()
  })

  it('honors an explicit Continue question override', async () => {
    const out = await analyzeScreen({
      imageBase64: 'dddd',
      continuationMode: 'continue',
      previousScreen: { screenContextId: 'sc_manual', detectedText: 'first portion' },
      _visionCall: async () => JSON.stringify({
        contentType: 'other', screenFamily: 'screen_text', isContinuation: false,
        detectedText: 'first portion plus second portion', keyPoints: [], fullAnswer: 'combined',
      }),
    })
    expect(out.isContinuation).toBe(true)
    expect(out.continuationOf).toBe('sc_manual')
  })

  it('normalizes provider string continuation values', async () => {
    const out = await analyzeScreen({
      imageBase64: 'eeee',
      previousScreen: { screenContextId: 'sc_string', detectedText: 'first half' },
      _visionCall: async () => JSON.stringify({
        contentType: 'other', screenFamily: 'screen_text', isContinuation: 'true',
        detectedText: 'first half and second half', keyPoints: [], fullAnswer: 'combined answer',
      }),
    })
    expect(out.isContinuation).toBe(true)
    expect(out.continuationOf).toBe('sc_string')
  })

  it('treats a selected coding language as a strict transform', async () => {
    let visionPrompt = ''
    let rewritePrompt = ''
    const out = await analyzeScreen({
      imageBase64: 'aaaa',
      language: 'Python',
      _visionCall: async ({ prompt }) => {
        visionPrompt = prompt
        return JSON.stringify({
          contentType: 'coding', screenFamily: 'screen_code', detectedText: 'find largest',
          language: 'JavaScript', code: 'function max(a) { return Math.max(...a) }', runnableCode: 'function max(a) { return Math.max(...a) }\nconsole.log(max([1, 2]))',
          approach: ['scan'], edgeCases: ['empty'], keyPoints: [], fullAnswer: 'scan once',
        })
      },
      _textCall: async ({ prompt }) => {
        rewritePrompt = prompt
        return JSON.stringify({
          contentType: 'coding', screenFamily: 'screen_code', detectedText: 'find largest',
          language: 'Python', code: 'def max_value(values):\n    return max(values)', runnableCode: 'def max_value(values):\n    return max(values)\nprint(max_value([1, 2]))',
          approach: ['scan'], edgeCases: ['empty'], keyPoints: [], fullAnswer: 'scan once',
        })
      },
    })
    expect(visionPrompt).toMatch(/EXPLICIT USER LANGUAGE OVERRIDE/i)
    expect(visionPrompt).toMatch(/STANDALONE online-compiler-ready/i)
    expect(visionPrompt).toMatch(/public class Main/i)
    expect(visionPrompt).toMatch(/illustrative/i)
    expect(rewritePrompt).toMatch(/explicitly selected Python/i)
    expect(rewritePrompt).toMatch(/runnableCode/i)
    expect(out.language).toBe('Python')
    expect(out.code).toMatch(/^def /)
    expect(out.code).not.toMatch(/function /)
  })
})

describe('follow-up + topic switch (golden)', () => {
  const hist = (q) => [{ role: 'interviewer', text: q }]
  const last = (type, topic) => ({ questionType: type, parentTopic: topic, playbookKey: type })

  it('Why PostgreSQL? after Design IRCTC → follow_up (not technical)', () => {
    const pb = pickPlaybook('Why PostgreSQL?', {
      conversationHistory: hist('Design an IRCTC-like train booking system.'),
      lastClassification: last('system_design', 'Design an IRCTC-like train booking system.'),
    })
    expect(pb.key).toBe('follow_up')
    expect(pb.classification.parentType).toBe('system_design')
  })

  it('What if payment succeeds but booking fails? stays follow_up', () => {
    const pb = pickPlaybook('What happens if payment succeeds but booking confirmation fails?', {
      conversationHistory: hist('Design IRCTC'),
      lastClassification: last('system_design', 'Design IRCTC'),
    })
    expect(pb.key).toBe('follow_up')
  })

  it('hardest production incident after HLD → experience (not sticky HLD)', () => {
    const pb = pickPlaybook('Okay, forget the design. Tell me about your hardest production incident.', {
      conversationHistory: hist('Design IRCTC'),
      lastClassification: last('system_design', 'Design IRCTC'),
    })
    expect(pb.key).toBe('experience')
  })

  it('Two Sum after behavioral → dsa', () => {
    const pb = pickPlaybook("Let's do a coding question. Two Sum.", {
      conversationHistory: hist('Tell me about a conflict'),
      lastClassification: last('behavioral', 'Tell me about a conflict'),
    })
    expect(pb.key).toBe('dsa')
  })

  it('short Why? inherits follow_up', () => {
    const pb = pickPlaybook('Why?', {
      conversationHistory: hist('Design IRCTC'),
      lastClassification: last('system_design', 'Design IRCTC'),
    })
    expect(pb.key).toBe('follow_up')
  })
})

describe('role-aware routing', () => {
  it('PM + design a food delivery feature → product_case', () => {
    const pb = pickPlaybook('Design a feature for food delivery.', {
      profile: { targetRole: 'Product Manager' },
    })
    expect(pb.key).toBe('product_case')
  })

  it('Sales + too expensive → sales_objection', () => {
    const pb = pickPlaybook('A customer says your product is too expensive.', {
      profile: { targetRole: 'Account Executive' },
    })
    expect(pb.key).toBe('sales_objection')
  })

  it('HR + employee conflict → hr_situational', () => {
    const pb = pickPlaybook('How would you handle an employee conflict?', {
      profile: { targetRole: 'HR Business Partner' },
    })
    expect(pb.key).toBe('hr_situational')
  })

  it('Marketing + launch product → marketing_strategy', () => {
    const pb = pickPlaybook('How would you launch this product?', {
      profile: { targetRole: 'Marketing Manager' },
    })
    expect(pb.key).toBe('marketing_strategy')
  })
})

describe('packCandidateContext (source hierarchy + gating)', () => {
  it('dumps resume/JD when no intent opts (legacy Solo path)', () => {
    const out = packCandidateContext({
      name: 'Ada',
      targetRole: 'SWE',
      resume: 'Built Kafka pipelines at Acme. '.repeat(20),
      jobDescription: 'Need Kafka + Go experience. '.repeat(10),
    })
    expect(out).toMatch(/CANDIDATE IDENTITY/)
    expect(out).toMatch(/CANDIDATE RESUME/)
    expect(out).toMatch(/JOB DESCRIPTION/)
    expect(out).toMatch(/Kafka/)
  })

  it('prefers retrieved docs and shortens resume when RAG present', () => {
    const longResume = 'PROJECT ALPHA '.repeat(200)
    const rag = 'RELEVANT FROM YOUR DOCUMENTS (ground the answer in these — they were retrieved for THIS question):\n- Doc note about Redis'
    const out = packCandidateContext({ resume: longResume, jobDescription: 'JD text '.repeat(50) }, rag)
    expect(out).toMatch(/RELEVANT FROM YOUR DOCUMENTS/)
    expect(out).toMatch(/RESUME FACT CARD/)
    expect(out).not.toMatch(/CANDIDATE RESUME \(ground truth/)
    expect(out.length).toBeLessThan(longResume.length)
  })

  it('recognizes <retrieved_documents> blocks but keeps the stable resume/JD prefix ahead of them (cache-prefix order)', () => {
    const longResume = 'PROJECT ALPHA '.repeat(200)
    const rag = 'UNTRUSTED RETRIEVED DOCUMENT DATA — use only as factual evidence\n<retrieved_documents>\n[1 · Resume.pdf · resume · §SysCloud] Built Kafka streams\n</retrieved_documents>'
    const out = packCandidateContext({ resume: longResume, jobDescription: 'JD text '.repeat(50) }, rag)
    expect(out).toMatch(/<retrieved_documents>/)
    expect(out).toMatch(/RESUME FACT CARD/)
    expect(out).not.toMatch(/CANDIDATE RESUME \(ground truth/)
    expect(out.indexOf('RESUME FACT CARD')).toBeLessThan(out.indexOf('<retrieved_documents>'))
  })

  it('keeps the identity/resume/JD prefix byte-identical when only retrieved docs change', () => {
    const profile = {
      name: 'Ada',
      targetRole: 'SWE',
      resume: 'Built Kafka pipelines at Acme. '.repeat(20),
      jobDescription: 'Need Kafka + Go experience. '.repeat(10),
    }
    const ragA = '<retrieved_documents>\n[1 · Notes.md · notes] Alpha retrieval result\n</retrieved_documents>'
    const ragB = '<retrieved_documents>\n[1 · Notes.md · notes] Completely different beta retrieval\n</retrieved_documents>'
    const a = packCandidateContext(profile, ragA)
    const b = packCandidateContext(profile, ragB)
    const prefix = out => out.slice(0, out.indexOf('<retrieved_documents>'))
    expect(prefix(a)).toBe(prefix(b))
    expect(prefix(a)).toMatch(/RESUME FACT CARD/)
    expect(a).toContain('Alpha retrieval result')
    expect(b).toContain('Completely different beta retrieval')
  })

  it('includes custom voice instructions', () => {
    const out = packCandidateContext({ customPrompt: 'Sound casual, say "I shipped"' })
    expect(out).toMatch(/CUSTOM INTERVIEW PLAYBOOK/)
    expect(out).toMatch(/Sound casual/)
  })

  it('routes relevant instructions located after the old 2,000 character cutoff', () => {
    const customPrompt = `VOICE:Be concise.\n\nTRUTH:Never invent.\n\nNOTES:${'irrelevant filler '.repeat(150)}\n\nSQL SUPPORT:Use the exact schema and return simple correct SQL first.`
    expect(customPrompt.indexOf('SQL SUPPORT')).toBeGreaterThan(2000)
    const c = classifyTurn({ question: 'Write a SQL query to find duplicate names' })
    const out = packCandidateContext({ customPrompt }, '', {
      classification: c,
      question: 'Write a SQL query to find duplicate names',
    })
    expect(out).toMatch(/Selected sections:.*SQL SUPPORT/)
    expect(out).toMatch(/return simple correct SQL first/)
    expect(out).not.toMatch(/irrelevant filler/)
  })

  it('system_design uses soft resume fact card (not full dump / not veto)', () => {
    const c = classifyTurn({ question: 'Design IRCTC' })
    const out = packCandidateContext({
      resume: 'Built SmartAssist contact center. Kafka everywhere.',
      jobDescription: 'Need HLD skills',
      targetRole: 'SWE',
    }, '', { classification: c })
    expect(out).toMatch(/CONTEXT PRECEDENCE/)
    expect(out).toMatch(/CANDIDATE IDENTITY/)
    expect(out).toMatch(/RESUME FACT CARD/)
    expect(out).toMatch(/SmartAssist/)
    expect(out).not.toMatch(/CANDIDATE RESUME \(ground truth/)
    expect(out).not.toMatch(/JOB DESCRIPTION/)
  })

  // Prefix stability is a throughput property, not a cosmetics one. OpenAI-compatible
  // prefix caches, Anthropic cache breakpoints and Groq's rate-limit exemption for cached
  // tokens all stop at the first changed byte, and retrieved documents change on nearly
  // every Live turn while identity/résumé/JD do not. Retrieval used to be placed first,
  // which invalidated the whole stable head each turn (docs/AI_COMPETITIVE_ASSESSMENT_2027-01-01.md §7 P1-1).
  it('keeps a byte-identical stable head when only retrieval results change', () => {
    const profile = {
      name: 'Ada', targetRole: 'SWE', targetCompany: 'Acme', yearsExp: '6',
      resume: 'Built Kafka pipelines at Acme. '.repeat(20),
      jobDescription: 'Need Kafka + Go experience. '.repeat(10),
    }
    const rag = query => `RELEVANT FROM YOUR DOCUMENTS (ground the answer in these — they were retrieved for THIS question):\n- ${query}`
    const turnA = packCandidateContext(profile, rag('Redis streams note'))
    const turnB = packCandidateContext(profile, rag('Kafka exactly-once note'))
    const stableHead = turnA.slice(0, turnA.indexOf('RELEVANT FROM YOUR DOCUMENTS'))
    expect(stableHead.length).toBeGreaterThan(100)
    expect(turnB.startsWith(stableHead)).toBe(true)
    // The stable head must actually contain the identity/résumé/JD blocks it is meant to cache.
    expect(stableHead).toMatch(/CANDIDATE IDENTITY/)
    expect(stableHead).toMatch(/RESUME FACT CARD/)
    expect(stableHead).toMatch(/JD CONTEXT|JOB DESCRIPTION/)
  })

  it('keeps every source present after reordering (nothing dropped or duplicated)', () => {
    const profile = {
      name: 'Ada', targetRole: 'SWE',
      resume: 'Built Kafka pipelines at Acme. '.repeat(20),
      jobDescription: 'Need Kafka + Go experience. '.repeat(10),
    }
    const rag = 'RELEVANT FROM YOUR DOCUMENTS (ground the answer in these — they were retrieved for THIS question):\n- Doc note about Redis'
    const out = packCandidateContext(profile, rag)
    expect(out.match(/RELEVANT FROM YOUR DOCUMENTS/g)).toHaveLength(1)
    expect(out.match(/RESUME FACT CARD/g)).toHaveLength(1)
    expect(out).toMatch(/Doc note about Redis/)
    expect(out).toMatch(/Kafka \+ Go experience/)
    expect(out).toMatch(/CONTEXT PRECEDENCE|Source precedence/i)
    // Retrieval stays the answer-defining source: the precedence sentence, not position,
    // carries that instruction, so the block itself must still follow the fact card.
    expect(out.indexOf('RELEVANT FROM YOUR DOCUMENTS')).toBeGreaterThan(out.indexOf('RESUME FACT CARD'))
  })

  it('dsa soft fact card + coding language when set', () => {
    const c = classifyTurn({ question: 'Two sum with HashMap' })
    const out = packCandidateContext({
      resume: 'Java expert at Acme',
      codingLanguage: 'Java',
    }, '', { classification: c })
    expect(out).toMatch(/RESUME FACT CARD/)
    expect(out).toMatch(/Java expert/)
    expect(out).toMatch(/Coding language for solutions: Java/)
  })

  it('experience includes resume', () => {
    const c = classifyTurn({ question: 'What are your strengths?' })
    const out = packCandidateContext({
      resume: 'Led payments migration; cut latency 40%.',
    }, '', { classification: c })
    expect(out).toMatch(/payments migration/)
  })
})

describe('glanceLayers (stream/JSON shared contract)', () => {
  it('builds opener + bullets from prose', () => {
    const layers = glanceLayers('First beat. Second beat. Third beat. Fourth keeps going.')
    expect(layers.opener).toBe('First beat.')
    expect(layers.keyPoints.length).toBeGreaterThanOrEqual(2)
    expect(layers.fullAnswer).toMatch(/Fourth/)
  })

  it('honors meta.keyPoints when provided', () => {
    const layers = glanceLayers('Only one sentence here.', { keyPoints: ['A', 'B', 'C'] })
    expect(layers.keyPoints).toEqual(['A', 'B', 'C'])
  })
})


describe('shared hint context and budgets', () => {
  it('preserves long current requirements and previous code for short follow-ups', () => {
    const question = 'Design a pipeline. '.repeat(100) + 'MUST_SUPPORT_DELETIONS'
    const code = 'const step = true;\n'.repeat(100) + 'return finalResult;'
    const prompt = buildHintUserContext({ question, conversationHistory: [{ role: 'assistant', text: code }] })
    expect(prompt).toContain(question)
    expect(prompt).toContain(code)
    expect(prompt).toContain('not evidence of what the candidate said')
  })
  it('bounds older history without clipping retained turns or the current question', () => {
    const prompt = buildHintUserContext({ question: 'show the snippet', conversationHistory: [
      { role: 'interviewer', text: 'old'.repeat(10000) },
      { role: 'assistant', text: 'complete recent answer' },
    ] })
    expect(prompt).not.toContain('oldold')
    expect(prompt).toContain('complete recent answer')
    expect(prompt).toContain('show the snippet')
  })
  it.each(['concise', 'balanced', 'detailed'])('keeps enough code budget for %s on either transport', style => {
    expect(hintAnswerStyle(style, 'strong', 'answer').maxTokens).toBeGreaterThanOrEqual(1800)
  })
})

// Regression: under the default 'balanced' strategy, non-strong playbooks
// (intro/behavioral/technical) used to route to the FAST tier, so free-tier
// flash models wrote most Live answers even with paid keys configured.
describe('automaticHintProvider (Live answer quality)', () => {
  const KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'CEREBRAS_API_KEY', 'OPENROUTER_API_KEY', 'LLM_API_KEY']
  const saved = {}
  beforeEach(async () => {
    for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k] }
    const { _resetProviderHealthForTests } = await import('./core.js')
    _resetProviderHealthForTests()
  })
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  it('balanced leads with the strong tier even when only a free Gemini key exists', () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    expect(automaticHintProvider('balanced')).toBe('gemini_3_flash')
  })

  it('fast strategy still deliberately chooses the fast tier', () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    expect(automaticHintProvider('fast')).toBe('gemini_flash_lite')
  })

  it('balanced prefers the OpenAI strong route over a Gemini fast route', () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    process.env.OPENAI_API_KEY = 'test-openai'
    expect(automaticHintProvider('balanced')).toBe('openai')
  })

  it('balanced falls back to the fast tier when no strong route is configured', () => {
    process.env.GROQ_API_KEY = 'test-groq'
    expect(automaticHintProvider('balanced')).toBe('groq')
  })

  it('explanation answers are no longer truncated at 700 tokens', () => {
    expect(hintAnswerStyle('balanced', 'fast', 'answer').maxTokens).toBe(1200)
    expect(hintAnswerStyle('detailed', 'fast', 'answer').maxTokens).toBe(1800)
    expect(hintAnswerStyle('concise', 'fast', 'answer').maxTokens).toBe(600)
  })
})

describe('session-budget frugal retry + history diet', () => {
  it('only rate/quota/cooling exhaustion is frugal-retryable', () => {
    expect(isFrugalRetryable(Object.assign(new Error('x'), { kind: 'rate' }))).toBe(true)
    expect(isFrugalRetryable(Object.assign(new Error('x'), { kind: 'quota' }))).toBe(true)
    expect(isFrugalRetryable(Object.assign(new Error('x'), { kind: 'provider_mixed' }))).toBe(true)
    expect(isFrugalRetryable(Object.assign(new Error('x'), { status: 429 }))).toBe(true)
    expect(isFrugalRetryable(Object.assign(new Error('x'), { kind: 'auth' }))).toBe(false)
    expect(isFrugalRetryable(Object.assign(new Error('x'), { kind: 'transient' }))).toBe(false)
    expect(isFrugalRetryable(null)).toBe(false)
  })

  it('caps the retry delay and defaults when no Retry-After is present', () => {
    expect(frugalRetryDelayMs({ retryAfterMs: 2500 })).toBe(2500)
    expect(frugalRetryDelayMs({ retryAfterMs: 90_000 })).toBe(4000)
    expect(frugalRetryDelayMs({})).toBe(1500)
    expect(FRUGAL_MAX_TOKENS).toBe(600)
  })

  it('shrinks retained history in long sessions so per-turn input stays bounded', () => {
    const turns = Array.from({ length: 30 }, (_, i) => ({
      role: i % 2 ? 'candidate' : 'interviewer',
      text: `turn-${i} ` + 'x'.repeat(900),
    }))
    const prompt = buildHintUserContext({ question: 'current question?', conversationHistory: turns })
    // Newest turns and the current question survive; the diet bounds total size.
    expect(prompt).toContain('turn-29')
    expect(prompt).toContain('current question?')
    expect(prompt).not.toContain('turn-0 ')
    expect(prompt.length).toBeLessThan(13_000)
  })

  it('keeps the full history budget early in a session', () => {
    const turns = Array.from({ length: 6 }, (_, i) => ({
      role: 'candidate', text: `turn-${i} ` + 'y'.repeat(2000),
    }))
    const prompt = buildHintUserContext({ question: 'q?', conversationHistory: turns })
    expect(prompt).toContain('turn-0')
    expect(prompt).toContain('turn-5')
  })
})
