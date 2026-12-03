import { describe, expect, it, vi } from 'vitest'
import { streamText } from './core.js'
import { streamHint } from './interview.js'

vi.mock('./core.js', async importOriginal => ({ ...await importOriginal(), streamText: vi.fn() }))

describe('Live hint prefix processing', () => {
  it.each([
    ['Use a ', 'map.', 'Use a map.'],
    ['Use a map.\n\n', '- Compare keys.', 'Use a map.\n\n- Compare keys.'],
  ])('preserves the streaming boundary after stripping metadata from %j', async (start, next, expected) => {
    streamText.mockImplementationOnce(async ({ onToken }) => {
      onToken('META: {"type":"technical","confidence":"general"}\n' + start)
      onToken(next)
    })
    const chunks = []
    await streamHint({ question: 'What is a lookup table?', autoSkip: false }, { onToken: text => chunks.push(text) })
    expect(chunks.join('')).toBe(expected)
  })
})
