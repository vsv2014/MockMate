// Reports whether the SERVER-SIDE Composio configuration needed by the
// Google Drive connector is present. Prints variable names/status only —
// never values — and makes no network calls and no SDK client construction.
// Exit 0 = ready, 2 = configuration missing (same convention as the managed
// E2E harness). See docs/COMPOSIO_SETUP.md for where each value comes from.
import { pathToFileURL } from 'node:url'

export const REQUIRED_VARS = ['COMPOSIO_API_KEY', 'COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID']
export const OPTIONAL_VARS = ['COMPOSIO_GOOGLEDRIVE_TOOLKIT_VERSION']
const TOOLKIT_VERSION_RE = /^\d{8}_\d{2}$/

export function evaluateComposioConfig(env = process.env) {
  const checks = []
  for (const name of REQUIRED_VARS) {
    const value = String(env[name] ?? '').trim()
    checks.push({
      name,
      status: value ? 'set' : 'missing',
      problem: !value ? 'required but not set in the backend environment' : null,
    })
  }
  const authConfigId = String(env.COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID ?? '').trim()
  if (authConfigId && /\s/.test(authConfigId)) {
    const check = checks.find(c => c.name === 'COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID')
    check.status = 'invalid'
    check.problem = 'contains whitespace; paste only the auth config id'
  }
  const toolkitVersion = String(env.COMPOSIO_GOOGLEDRIVE_TOOLKIT_VERSION ?? '').trim()
  checks.push({
    name: 'COMPOSIO_GOOGLEDRIVE_TOOLKIT_VERSION',
    status: !toolkitVersion ? 'unset (uses latest toolkit at runtime)' : TOOLKIT_VERSION_RE.test(toolkitVersion) ? 'set' : 'set (unexpected format; expected e.g. 20261228_00)',
    problem: null,
  })
  const ready = checks.filter(c => REQUIRED_VARS.includes(c.name)).every(c => c.status === 'set')
  return { ready, checks }
}

async function sdkImportOk() {
  const sdk = await import('@composio/core')
  return typeof sdk.Composio === 'function'
}

async function main() {
  const { ready, checks } = evaluateComposioConfig()
  console.log('Composio Google Drive connector — server-side configuration')
  for (const check of checks) {
    console.log(`  ${check.name}: ${check.status}${check.problem ? ' — ' + check.problem : ''}`)
  }
  let sdkOk = false
  try { sdkOk = await sdkImportOk() } catch { sdkOk = false }
  console.log(`  @composio/core import: ${sdkOk ? 'ok' : 'FAILED (run npm install)'}`)
  if (ready && sdkOk) {
    console.log('Ready. Restart the MockMate backend (so it picks up the env), then use')
    console.log('Sources & ARCH → Connect provider → "Google Drive via Composio" in the desktop app.')
    console.log('Full steps: docs/COMPOSIO_SETUP.md')
    return 0
  }
  console.log('Not configured yet. These values live ONLY on the MockMate backend')
  console.log('(never in the desktop app or installer):')
  console.log('  1. Create/access your Composio project and copy its project API key.')
  console.log('  2. Create a Google Drive auth config (read-only scopes) and copy its id.')
  console.log('  3. Set COMPOSIO_API_KEY and COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID in the')
  console.log('     backend environment, restart the backend, and re-run this check.')
  console.log('Step-by-step: docs/COMPOSIO_SETUP.md')
  return 2
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(code => process.exit(code)).catch(() => process.exit(2))
}
