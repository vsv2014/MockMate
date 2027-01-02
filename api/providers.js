import { publicProxyDisabled } from './_lib/publicProxyGuard.js'
import { logEvent } from './_lib/traceContext.js'
import { availableProviders, allProviders, deepgramConfigured, searchConfigured, listModels, getModelDiscoveryStatus, describeAutomaticRouting } from './_lib/core.js'

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' })
  if (publicProxyDisabled(res)) return
  if (req.query?.only === 'models') {
    try { const models = await listModels(); return res.status(200).json({ models, ...getModelDiscoveryStatus(models) }) }
    catch (error) { logEvent('warn', 'api', 'models_unavailable', { message: String(error?.message || error).slice(0, 300) }); return res.status(200).json({ models: [], discoveredProviders: [] }) }
  }
  res.status(200).json({ providers: availableProviders(), allProviders: allProviders(), deepgram: deepgramConfigured(), search: searchConfigured(), routing: describeAutomaticRouting() })
}
