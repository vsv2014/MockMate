// Deterministic, candidate-facing starter derived from the canonical rehearsal bank.
// No résumé/PII, scraping, LLM grading, or third-party data is required.
import { selectScenario } from '../shared/rehearsal/scenarios.js'

export function buildRoleRehearsalStarter(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['publicRole','publicJobDescription','approvedPublicInput'].includes(k)) ||
      input.approvedPublicInput !== true) throw new Error('Only explicitly approved public role/JD input is supported.')
  const { publicRole, publicJobDescription } = input
  if (typeof publicRole !== 'string' || !publicRole.trim() || publicRole.length > 160 ||
      typeof publicJobDescription !== 'string' || !publicJobDescription.trim() || publicJobDescription.length > 8000)
    throw new Error('Provide a bounded public role and public job description.')
  const scenario=selectScenario({targetRole:publicRole,jobDescription:publicJobDescription})
  return {
    contractVersion: '1.0.0',
    purpose:'practice-only', source:'MockMate public scenario bank',
    role:publicRole.trim(), scenarioId:scenario.id, scenarioVersion:scenario.version,
    rubricVersion:scenario.rubricVersion, title:scenario.title, difficulty:scenario.difficulty,
    prompt:scenario.prompt, requirements:scenario.requirements.map(r=>({id:r.id,text:r.text})),
    nextStep:'Start the named MockMate design rehearsal. Ask clarifying questions before the initial design; the change and scoring are revealed only during practice.',
  }
}
