import { describe, expect, it } from 'vitest'
import { scoreProgress } from '../../shared/scoreProgress.js'

const row = (ts, score, extra = {}) => ({ id: `s_${ts}`, ts, score, mode: 'solo', label: 'SDE', ...extra })

describe('scoreProgress', () => {
  it('orders scores oldest to newest and reports the change', () => {
    expect(scoreProgress([row(2, 70), row(1, 50)])).toEqual([{ label: 'SDE', scores: [50, 70], change: 20 }])
  })

  it('keeps roles separate and skips Live, rehearsal and unscored sessions', () => {
    expect(scoreProgress([
      row(1, 40), row(2, 80, { label: 'Analyst' }), row(3, null),
      row(4, 90, { mode: 'live' }), row(5, 90, { id: 'rehearsal_1' }),
    ])).toEqual([])
  })

  it('shows only the most recent scores', () => {
    const rows = Array.from({ length: 8 }, (_, i) => row(i + 1, i * 10))
    expect(scoreProgress(rows)[0]).toMatchObject({ scores: [20, 30, 40, 50, 60, 70], change: 50 })
  })
})
