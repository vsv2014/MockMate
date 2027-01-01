// Score trend for saved Solo practice, grouped by the session label (company · role).
// Scores from different roles are never mixed.
export function scoreProgress(sessions = [], { maxGroups = 3, maxScores = 6 } = {}) {
  const groups = new Map()
  for (const s of [...sessions].sort((a, b) => a.ts - b.ts)) {
    if (s.mode !== 'solo' || !Number.isFinite(s.score) || String(s.id).startsWith('rehearsal_')) continue
    const label = s.label || 'Interview'
    const group = groups.get(label) || { label, latestTs: 0, scores: [] }
    group.scores.push(s.score)
    group.latestTs = s.ts
    groups.set(label, group)
  }
  return [...groups.values()]
    .filter(group => group.scores.length >= 2)
    .sort((a, b) => b.latestTs - a.latestTs)
    .slice(0, maxGroups)
    .map(({ label, scores }) => {
      const shown = scores.slice(-maxScores)
      return { label, scores: shown, change: shown.at(-1) - shown[0] }
    })
}
