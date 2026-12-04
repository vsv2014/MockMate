import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const SDK_VERSION = '0.33.0'
const CLIENT_VERSION = '2.1.36'
const SDK_LOCK_PATH = 'node_modules/@composio/core'
const CLIENT_LOCK_PATH = 'node_modules/@composio/client'
const childMode = process.argv.includes('--electron-child')

function fail(message) {
  throw new Error(`Composio compatibility check failed: ${message}`)
}

async function importSdk(runtime) {
  // Import only. Constructing the client can initialize provider networking and
  // telemetry, so authenticated behavior belongs in an explicit integration test.
  const sdk = await import('@composio/core')
  if (typeof sdk.Composio !== 'function') {
    fail(`${runtime} did not expose the Composio constructor`)
  }
  return {
    runtime,
    node: process.versions.node,
    electron: process.versions.electron || null,
    sdk: SDK_VERSION,
    client: CLIENT_VERSION,
  }
}

if (childMode) {
  const result = await importSdk('electron-node')
  process.stdout.write(`${JSON.stringify(result)}\n`)
} else {
  const [manifest, lock] = await Promise.all([
    readFile(new URL('../package.json', import.meta.url), 'utf8').then(JSON.parse),
    readFile(new URL('../package-lock.json', import.meta.url), 'utf8').then(JSON.parse),
  ])

  if (manifest.devDependencies?.['@composio/core'] !== SDK_VERSION) {
    fail(`package.json must pin @composio/core exactly to ${SDK_VERSION}`)
  }

  const sdkLock = lock.packages?.[SDK_LOCK_PATH]
  const clientLock = lock.packages?.[CLIENT_LOCK_PATH]
  if (sdkLock?.version !== SDK_VERSION || sdkLock.dev !== true) {
    fail(`lockfile must keep @composio/core ${SDK_VERSION} development-only`)
  }
  if (sdkLock.dependencies?.['@composio/client'] !== CLIENT_VERSION) {
    fail(`@composio/core must request @composio/client ${CLIENT_VERSION}`)
  }
  if (clientLock?.version !== CLIENT_VERSION || clientLock.dev !== true) {
    fail(`lockfile must keep @composio/client ${CLIENT_VERSION} development-only`)
  }
  if (lock.packages?.['']?.dependencies?.['@composio/core']) {
    fail('@composio/core must not become a production dependency')
  }

  const nodeResult = await importSdk('node')
  const require = createRequire(import.meta.url)
  const electronPath = require('electron')
  const child = spawnSync(
    electronPath,
    [fileURLToPath(import.meta.url), '--electron-child'],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        COMPOSIO_API_KEY: '',
      },
      timeout: 30_000,
    },
  )

  if (child.error) fail(`Electron child could not start: ${child.error.message}`)
  if (child.status !== 0) {
    fail(`Electron import exited ${child.status}: ${child.stderr.trim()}`)
  }

  let electronResult
  try {
    electronResult = JSON.parse(child.stdout.trim())
  } catch {
    fail(`Electron import returned unexpected output: ${child.stdout.trim()}`)
  }
  if (electronResult.runtime !== 'electron-node' || !electronResult.electron) {
    fail('Electron child did not run under Electron')
  }

  console.log(JSON.stringify({ ok: true, node: nodeResult, electron: electronResult }, null, 2))
}
