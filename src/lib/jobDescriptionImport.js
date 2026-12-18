import { fetchPublicJobDescription } from '../../shared/companyBoards.js'
import { activeAccountScope } from './accountScope.js'
import { previewSelectedSource } from './connectedSources.js'

/**
 * User-initiated public JD preview. The only network operation is the selected
 * ATS request; hashing and preview creation are local and perform no AI call.
 */
export async function previewJobDescription(value, { kitId, fetchImpl } = {}) {
  if (!kitId) throw new Error('Choose a preparation Kit before importing a public job description')
  const scope = activeAccountScope()
  const fetched = await fetchPublicJobDescription(value, fetchImpl)
  if (scope !== activeAccountScope()) throw new Error('Account changed during public job import; review the posting again')
  const input = { ...fetched, kitId }
  const preview = await previewSelectedSource(input)
  if (scope !== activeAccountScope()) throw new Error('Account changed during public job preview; nothing was saved')
  return { input, preview }
}
