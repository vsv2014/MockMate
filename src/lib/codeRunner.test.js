import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { CODE_RUNNER_DISABLED_MESSAGE, canRunLanguage, runJavaScriptIsolated } from './codeRunner.js'

describe('disabled code runner', () => {
  it('fails closed for every language and never constructs a worker', async () => {
    expect(canRunLanguage('javascript')).toBe(false)
    expect(canRunLanguage('JS')).toBe(false)
    expect(canRunLanguage('python')).toBe(false)
    const worker = vi.fn()
    vi.stubGlobal('Worker', worker)
    await expect(runJavaScriptIsolated('globalThis.compromised = true')).resolves.toMatchObject({
      ok: false, disabled: true, error: CODE_RUNNER_DISABLED_MESSAGE,
    })
    expect(worker).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('ships no dynamic evaluator in the compatibility worker', () => {
    const source = readFileSync(new URL('../../public/code-runner-worker.js', import.meta.url), 'utf8')
    expect(source).not.toMatch(/new\s+Function|\beval\s*\(|unsafe-eval/)
  })
})
