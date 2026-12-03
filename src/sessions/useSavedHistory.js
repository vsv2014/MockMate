import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { deleteSessionAsync, getSessionAsync, loadSessionsAsync } from '../history'
import { activeAccountScope } from '../lib/accountScope'
import { retrySavedEvaluation } from '../lib/evaluationRecovery'

// The account shell owns this hook so Home and History share the same saved sessions.
export function useSavedHistory(view, setView) {
  const [sessions, setSessions] = useState([])
  const [historyHasMore, setHistoryHasMore] = useState(false)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [openSession, setOpenSession] = useState(null)
  const historyRequestRef = useRef(0)
  const historyPageRef = useRef({ request: null, nextOffset: 0, hasMore: false })
  const [evaluationRetryId, setEvaluationRetryId] = useState(null)
  const runSavedEvaluation = async id => {
    if (evaluationRetryId) return
    if (!window.confirm('Retry scoring from the saved candidate transcript? This makes a new AI provider request and may consume credits.')) return
    setEvaluationRetryId(id)
    setHistoryError('')
    try {
      const saved = await retrySavedEvaluation(id)
      setOpenSession(current => current?.id === id ? saved : current)
      await refreshSessions()
    } catch (error) {
      setHistoryError(error?.message || 'Evaluation failed. The original transcript is preserved.')
    } finally { setEvaluationRetryId(null) }
  }
  const invalidateHistoryPage = useCallback(() => {
    historyPageRef.current.request = null
    setHistoryBusy(false)
  }, [])
  const refreshSessions = useCallback(async (loadNextPage = false) => {
    const paging = historyPageRef.current
    if (loadNextPage && (paging.request || !paging.hasMore)) return
    const offset = loadNextPage ? paging.nextOffset : 0
    if (!loadNextPage) {
      paging.nextOffset = 0
      paging.hasMore = false
      setHistoryHasMore(false)
    }
    const scope = activeAccountScope()
    const request = { scope }
    paging.request = request
    setHistoryBusy(true)
    const isCurrent = () => paging.request === request && request.scope === activeAccountScope()
    try {
      const result = await loadSessionsAsync(offset)
      if (!isCurrent()) return
      paging.nextOffset = offset + result.sessions.length
      paging.hasMore = result.sessions.length > 0 && paging.nextOffset < result.total
      setSessions(rows => {
        const page = offset ? [...rows, ...result.sessions] : result.sessions
        return [...new Map(page.map(row => [row.id, row])).values()]
      })
      setHistoryHasMore(paging.hasMore)
      setHistoryError(result.warning || '')
    } catch {
      if (isCurrent()) setHistoryError('History could not be loaded. Legacy data is retained; retry or export before changing versions.')
    } finally {
      if (paging.request === request) {
        paging.request = null
        if (scope === activeAccountScope()) setHistoryBusy(false)
      }
    }
  }, [])
  useLayoutEffect(() => {
    if (view === 'history' || view === 'home') return invalidateHistoryPage
  }, [view, invalidateHistoryPage])
  useEffect(() => {
    if (view === 'history' || view === 'home') refreshSessions()
  }, [view, refreshSessions])

  function openHistory() {
    historyRequestRef.current += 1
    setOpenSession(null)
    if (view === 'history') refreshSessions()
    else setView('history')
  }
  async function openSavedSession(id) {
    const request = ++historyRequestRef.current
    const scope = activeAccountScope()
    if (view !== 'history') {
      setOpenSession(null)
      setView('history')
    }
    const isCurrent = () => request === historyRequestRef.current && scope === activeAccountScope()
    try {
      const legacyReadOnly = sessions.some(row => row.id === id && row.legacyReadOnly === true)
      const session = await getSessionAsync(id, { legacyReadOnly })
      if (!session) throw new Error('Session unavailable')
      if (isCurrent()) setOpenSession(session)
    } catch {
      if (isCurrent()) setHistoryError('This session could not be opened. Please retry.')
    }
  }

  function clearSelection() {
    setOpenSession(null)
  }

  function invalidateRequests() {
    historyRequestRef.current += 1
    invalidateHistoryPage()
  }

  async function deleteSavedSession(id) {
    if (!window.confirm('Delete this session from History? Original legacy migration copies may still be retained.')) return
    if (sessions.find(row => row.id === id)?.legacyReadOnly) {
      setHistoryError('Read-only legacy sessions cannot be deleted until import is resolved.')
      return
    }
    try {
      await deleteSessionAsync(id)
      await refreshSessions()
    } catch {
      setHistoryError('Delete failed. The session has been retained.')
    }
  }

  return {
    sessions, historyHasMore, historyBusy, historyError, openSession, evaluationRetryId,
    runSavedEvaluation, refreshSessions, openHistory, openSavedSession, deleteSavedSession,
    invalidateRequests, clearSelection,
  }
}
