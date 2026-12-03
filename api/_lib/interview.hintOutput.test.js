import { beforeEach, describe, expect, it, vi } from 'vitest'
import { completeJSON, streamText } from './core.js'
import { generateHint, streamHint } from './interview.js'

vi.mock('./core.js', async importOriginal => ({
  ...await importOriginal(), completeJSON: vi.fn(), streamText: vi.fn(),
}))

const question = 'What is a lookup table?'
const answer = 'A lookup table maps keys to values.'

beforeEach(() => {
  completeJSON.mockReset()
  streamText.mockReset()
})

describe('Live hint output by transport', () => {
  it.each(['answer', 'coach'])('asks the %s JSON transport for only its JSON envelope', async mode => {
    completeJSON.mockResolvedValueOnce({ fullAnswer: answer })
    expect((await generateHint({ question, mode })).fullAnswer).toBe(answer)

    const instructions = completeJSON.mock.calls[0][0].messages[0].content
    expect(instructions).toContain('ONE JSON object')
    expect(instructions).toContain('{ "skip": true }')
    expect(instructions).not.toContain('META:')
    expect(instructions).not.toContain('[SKIP]')
  })

  it.each(['answer', 'coach'])('keeps the %s streaming contract and intentional automatic skip', async mode => {
    streamText.mockImplementationOnce(async ({ onToken }) => onToken('[SKIP]'))
    await expect(streamHint({ question, mode })).resolves.toMatchObject({ skipped: true })

    const instructions = streamText.mock.calls[0][0].messages[0].content
    expect(instructions).toContain('META:')
    expect(instructions).toContain('[SKIP]')
    expect(instructions).not.toContain('ONE JSON object only')
  })

  it('reports a manual streaming skip as an empty answer without retrying or emitting the sentinel', async () => {
    streamText.mockImplementationOnce(async ({ onToken }) => onToken('[SKIP]'))
    const onToken = vi.fn()

    await expect(streamHint({ question, autoSkip: false }, { onToken })).rejects.toMatchObject({ code: 'empty_output', status: 502 })
    expect(onToken).not.toHaveBeenCalled()
    expect(streamText).toHaveBeenCalledTimes(1)
    expect(streamText.mock.calls[0][0].messages[0].content).not.toContain('output EXACTLY "[SKIP]"')
  })

  it('reports a manual JSON skip as an empty answer without retrying', async () => {
    completeJSON.mockResolvedValueOnce({ skip: true })

    await expect(generateHint({ question, autoSkip: false })).rejects.toMatchObject({ code: 'empty_output', status: 502 })
    expect(completeJSON).toHaveBeenCalledTimes(1)
    expect(completeJSON.mock.calls[0][0].messages[0].content).not.toContain('"skip": true')
  })
})
