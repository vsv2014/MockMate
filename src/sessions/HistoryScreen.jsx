import React from 'react'
import { OPENROUTER_FREE_ROUTE } from '../../shared/modelRegistry.js'
import { T } from '../auth/tokens'
import { getScopedItem } from '../lib/accountScope'
import { downloadTextFile } from '../lib/clipboard'
import { canRetrySavedEvaluation } from '../lib/evaluationRecovery'
import { scoreProgress } from '../../shared/scoreProgress.js'
import SoloFeedback from '../SoloFeedback'
import { SessionsTable } from './SessionsTable'
import { LocalRecordingsLibrary } from './LocalRecordingsLibrary.jsx'

export default function HistoryScreen({ history, shellHeader }) {
  const {
    sessions, historyHasMore, historyBusy, historyError, openSession, evaluationRetryId,
    runSavedEvaluation, refreshSessions, openHistory, openSavedSession, deleteSavedSession,
  } = history
  const progress = scoreProgress(sessions)
  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      {openSession ? (
        <>
          {canRetrySavedEvaluation(openSession) && <div style={{ marginBottom: 12 }}>
            <button type="button" disabled={!!evaluationRetryId} onClick={() => runSavedEvaluation(openSession.id)}
              style={{ padding: '9px 14px', border: `1px solid ${T.accentBorder}`, borderRadius: 8, background: T.accentSoft,
                color: T.text1, fontSize: 13, fontFamily: T.font, cursor: evaluationRetryId ? 'wait' : 'pointer' }}>
              {evaluationRetryId === openSession.id ? 'Re-evaluating saved transcript…' : 'Retry scoring from saved transcript'}
            </button>
          </div>}
          {historyError && <div role="alert" style={{ color: '#fca5a5', marginBottom: 12 }}>{historyError}</div>}
          <LocalRecordingsLibrary runId={openSession.id} sessions={sessions} />
          <SoloFeedback key={openSession.id} report={openSession.id?.startsWith('rehearsal_') && !openSession.report?.rehearsal ? {rehearsal:{}} : openSession.report} transcript={openSession.transcript} allowRetry={openSession.mode === 'solo' && !openSession.legacyReadOnly && !openSession.id?.startsWith('rehearsal_') && !openSession.report?.rehearsal} retryProvider={openSession.setup?.freeModels ? OPENROUTER_FREE_ROUTE : ''}
            onAgain={openHistory} onAgainLabel="← Back to sessions" />
        </>
      ) : (
        <>
          <h1 style={shellHeader}>Sessions</h1>
          <LocalRecordingsLibrary sessions={sessions} />
          {historyError && <div role="alert">{historyError}<button type="button" disabled={historyBusy} onClick={() => refreshSessions()}>Retry History</button><button onClick={() => downloadTextFile('mockmate-legacy-history.json', getScopedItem('mm-sessions','[]'),'application/json')}>Export legacy data</button></div>}
          {progress.length > 0 && <section aria-label="Practice score progress" style={{ border: `1px solid ${T.border}`, background: T.surface1, borderRadius: T.rCard, padding: '12px 14px', marginBottom: 12, fontSize: 13, color: T.text2 }}>
            <strong style={{ color: T.text1 }}>Your practice scores</strong>
            {progress.map(({ label, scores, change }) => <div key={label} style={{ marginTop: 6, overflowWrap: 'anywhere' }}>
              {label}: {scores.map(score => (score / 10).toFixed(1)).join(' → ')} ({change > 0 ? '+' : ''}{(change / 10).toFixed(1)})
            </div>)}
            <div style={{ marginTop: 6, fontSize: 11, color: T.text3 }}>AI scores on varying questions. Treat them as a rough guide.</div>
          </section>}
          <div aria-busy={historyBusy}>
            {historyBusy && !sessions.length
              ? <p role="status">Loading sessions…</p>
              : <SessionsTable sessions={sessions} evaluationRetryId={evaluationRetryId} onRetryEvaluation={runSavedEvaluation}
                onOpen={s => openSavedSession(s.id)}
                onDelete={deleteSavedSession} />}
          </div>
          {historyHasMore && <button type="button" disabled={historyBusy} onClick={() => refreshSessions(true)}>{historyBusy ? 'Loading sessions…' : 'Load more sessions'}</button>}
        </>
      )}
    </div>
  )
}
