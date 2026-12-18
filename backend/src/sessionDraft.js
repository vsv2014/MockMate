// Hosted compatibility adapter. Route payload shapes stay unchanged; the
// canonical limits, Solo mode and validation rules live in shared/contracts.
import {
  validateSessionPayload as validateSharedPayload,
} from '../../shared/contracts/session.js'

export {
  SESSION_MODES,
  SESSION_SOURCES,
  RESPONSE_STYLES,
  TRANSCRIPT_ROLES,
  TRANSCRIPT_KINDS,
  SESSION_LIMITS,
  PLAYBOOK_LIMIT,
  normalizeSelectedDocumentIds,
  normalizeTranscript,
  normalizeSessionPayload,
} from '../../shared/contracts/session.js'

export function validateSessionPayload(input = {}) {
  // Keep the original hosted helper result exact: { value, error }. Field and
  // error-map metadata is available to new consumers from the shared contract,
  // but is not added to this established backend API.
  const { value, error } = validateSharedPayload(input)
  return { value, error }
}
