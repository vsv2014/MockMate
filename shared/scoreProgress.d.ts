export function scoreProgress(
  sessions?: Array<{ id?: string; ts: number; score?: number | null; mode?: string; label?: string }>,
  options?: { maxGroups?: number; maxScores?: number },
): Array<{ label: string; scores: number[]; change: number }>
