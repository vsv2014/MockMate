import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

const roomSource = readFileSync(new URL('./Room.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const endSource = roomSource.split('  async function end() {')[1].split('\n\n  return (')[0]

function fixture(apiFetch) {
  let current = true
  const speech = { stop: vi.fn() }
  const deps = {
    apiFetch, speech, setEnding: vi.fn(), hintRequest: { current: null },
    reportRequest: { current: null }, isCurrent: () => current,
    transcriptRef: { current: [{ role: 'candidate', text: 'Initial answer' }] },
    session: { role: 'candidate', name: 'Practice participant' }, onEnd: vi.fn(),
  }
  const compile = source => new Function(...Object.keys(deps), source)(...Object.values(deps))
  const end = compile(`return async function end() {${endSource}`)
  const cleanup = roomSource.match(/useLayoutEffect\(\(\) => \(\) => (reportRequest\.current\?\.abort\(\)), \[\]\)/)?.[1]
  return { ...deps, end, unmount: () => cleanup && compile(cleanup), accountChanged: () => { current = false } }
}

describe('Room report lifecycle', () => {
  it('aborts on unmount and ignores a provider response that completes anyway', async () => {
    const response = Promise.withResolvers()
    const h = fixture(vi.fn(() => response.promise))
    const pending = h.end()
    expect(h.apiFetch.mock.calls[0][1].signal?.aborted).toBe(false)
    h.unmount()
    expect(h.apiFetch.mock.calls[0][1].signal.aborted).toBe(true)
    response.resolve({ ok: true, json: async () => ({ report: { overallScore: 75 } }) })
    await pending
    expect(h.onEnd).not.toHaveBeenCalled()
  })

  it('discards a report when another account took ownership during the body read', async () => {
    const result = Promise.withResolvers()
    const h = fixture(vi.fn(async () => ({ ok: true, json: () => result.promise })))
    const pending = h.end()
    h.accountChanged()
    result.resolve({ report: { overallScore: 75 } })
    await pending
    expect(h.onEnd).not.toHaveBeenCalled()
  })

  it('scores a frozen transcript once even when End is invoked twice', async () => {
    const result = Promise.withResolvers()
    const h = fixture(vi.fn(async () => ({ ok: true, json: () => result.promise })))
    const initial = h.transcriptRef.current.slice()
    const pending = [h.end(), h.end()]
    h.transcriptRef.current.push({ role: 'interviewer', text: 'Later transcript' })
    result.resolve({ report: { overallScore: 75 } })
    await Promise.all(pending)
    expect(h.apiFetch).toHaveBeenCalledTimes(1)
    expect(h.onEnd).toHaveBeenCalledExactlyOnceWith({ overallScore: 75 }, initial)
  })
})
