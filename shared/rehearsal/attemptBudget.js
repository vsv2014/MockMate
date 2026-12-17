// A grading/clarification stage can use a primary request, bounded fallback
// or optional-parameter retry, and JSON repair. Each actual dispatch counts.
export const REHEARSAL_JSON_ATTEMPTS_PER_STAGE = 3
export const REHEARSAL_COMPARISON_STAGES = 3
export const REHEARSAL_COMPARISON_ATTEMPTS = REHEARSAL_JSON_ATTEMPTS_PER_STAGE * REHEARSAL_COMPARISON_STAGES
