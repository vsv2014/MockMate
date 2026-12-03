import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

const historySource = readFileSync(new URL('./useSavedHistory.js', import.meta.url), 'utf8')

function useCallbackSource(name) {
  return historySource.split(`const ${name} = useCallback(`)[1]?.split('\n  }, [])')[0] + '\n  }'
}

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

function historyHarness() {
  let rows = []
  const deps = {
    loadSessionsAsync: vi.fn(),
    activeAccountScope: () => 'test-account',
    historyPageRef: { current: { request: null, nextOffset: 0, hasMore: false } },
    setSessions: value => { rows = typeof value === 'function' ? value(rows) : value },
    setHistoryHasMore: vi.fn(), setHistoryError: vi.fn(), setHistoryBusy: vi.fn(),
  }
  const callback = source => new Function(...Object.keys(deps), `return (${source})`)(...Object.values(deps))
  return {
    ...deps,
    refresh: callback(useCallbackSource('refreshSessions')),
    leave: callback(useCallbackSource('invalidateHistoryPage')),
    get rows() { return rows },
  }
}

describe('Saved History paging', () => {
  it('issues a page once while rapid repeat clicks are pending', async () => {
    const h = historyHarness()
    const nextPage = deferred()
    h.loadSessionsAsync.mockResolvedValueOnce({ sessions: [{ id: 'first' }], total: 2 })
      .mockReturnValue(nextPage.promise)
    await h.refresh()
    const pending = [h.refresh(1), h.refresh(1)]
    nextPage.resolve({ sessions: [{ id: 'second' }], total: 2 })
    await Promise.all(pending)

    expect(h.loadSessionsAsync.mock.calls).toEqual([[0], [1]])
    expect(h.rows.map(row => row.id)).toEqual(['first', 'second'])
  })

  it.each(['refresh', 'navigation'])('discards an older page after %s', async action => {
    const h = historyHarness()
    const nextPage = deferred()
    h.loadSessionsAsync.mockResolvedValueOnce({ sessions: [{ id: 'old-first' }], total: 2 })
      .mockReturnValueOnce(nextPage.promise)
      .mockResolvedValueOnce({ sessions: [{ id: 'fresh-first' }], total: 1 })
    await h.refresh()
    const pending = h.refresh(1)
    if (action === 'refresh') await h.refresh()
    else h.leave()
    nextPage.resolve({ sessions: [{ id: 'stale-second' }], total: 2, warning: 'Stale warning' })
    await pending

    expect(h.rows.map(row => row.id)).toEqual([action === 'refresh' ? 'fresh-first' : 'old-first'])
    expect(h.setHistoryError).not.toHaveBeenCalledWith('Stale warning')
  })

  it('deduplicates overlapping results and advances the raw page offset', async () => {
    const h = historyHarness()
    h.loadSessionsAsync.mockResolvedValueOnce({ sessions: [{ id: 'first' }, { id: 'shared' }], total: 5 })
      .mockResolvedValueOnce({ sessions: [{ id: 'shared' }, { id: 'third' }], total: 5 })
      .mockResolvedValueOnce({ sessions: [{ id: 'fourth' }], total: 5 })
    await h.refresh()
    await h.refresh(2)
    await h.refresh(3)

    expect(h.loadSessionsAsync.mock.calls).toEqual([[0], [2], [4]])
    expect(h.rows.map(row => row.id)).toEqual(['first', 'shared', 'third', 'fourth'])
  })

  it('requires a fresh first page after a failed refresh before making another page request', async () => {
    const h = historyHarness()
    h.loadSessionsAsync.mockResolvedValueOnce({ sessions: [{ id: 'old-first' }], total: 2 })
      .mockRejectedValueOnce(new Error('Temporary storage failure'))
    await h.refresh()
    await h.refresh()
    await h.refresh(1)

    expect(h.loadSessionsAsync.mock.calls).toEqual([[0], [0]])
    expect(h.rows.map(row => row.id)).toEqual(['old-first'])
    expect(h.setHistoryHasMore).toHaveBeenLastCalledWith(false)
  })
})
