import React from 'react'
import { OPENROUTER_FREE_ROUTE } from '../../shared/modelRegistry.js'
import { T } from '../auth/tokens'
import { getScopedItem } from '../lib/accountScope'
import { downloadTextFile } from '../lib/clipboard'
import { canRetrySavedEvaluation } from '../lib/evaluationRecovery'
import SoloFeedback from '../SoloFeedback'
import { SessionsTable } from './SessionsTable'
import { LocalRecordingsLibrary } from './LocalRecordingsLibrary.jsx'

export default function HistoryScreen({ history, shellHeader }) {
  const {
    sessions, historyHasMore, historyBusy, historyError, openSession, evaluationRetryId,
    runSavedEvaluation, refreshSessions, openHistory, openSavedSession, deleteSavedSession,
  } = history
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
