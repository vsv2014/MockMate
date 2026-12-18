import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkArchitectureBoundaries } from './verify-architecture-boundaries.mjs'

const temporaryRoots = []
afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function config() {
  return {
    adoptions: [],
    privileged: {
      scanRoots: ['src', 'mobile', 'shared', 'electron', 'backend', 'api', 'scripts'],
      entries: [],
      implementationRoots: ['backend/', 'api/'],
      nodeTrustedRoots: ['backend/', 'api/', 'electron/', 'scripts/', 'mobile/scripts/'],
      nodeTrustedEntries: [],
      targetPatterns: ['backend/src/abl.js', 'backend/src/ablRevisions.js', 'backend/src/arch.js', 'api/_lib/'],
      exceptions: [],
    },
  }
}

function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-architecture-'))
  temporaryRoots.push(root)
  for (const [filename, source] of Object.entries(files)) {
    const target = path.join(root, filename)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, source)
  }
  return root
}

describe('architecture boundary fixtures', () => {
  it('rejects Node and backend imports from renderer/mobile runtime code', () => {
    const root = fixture({
      'src/bad.js': "import fs from 'node:fs'\nimport { loadAblSpec } from '../backend/src/abl.js'\n",
      'mobile/src/bad.ts': "import { loadAblSpec } from '../../backend/src/abl.js'\n",
      'backend/src/abl.js': 'export function loadAblSpec() { return null }\n',
    })
    const result = checkArchitectureBoundaries(root, config())
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.stringContaining("src/bad.js: privileged Node import 'node:fs'"),
      expect.stringContaining('src/bad.js: unapproved privileged import'),
      expect.stringContaining('mobile/src/bad.ts: unapproved privileged import'),
    ]))
  })

  it('requires an owned Electron exception and rejects stale exceptions', () => {
    const root = fixture({
      'electron/main.cjs': "async function preview() { const { loadAblSpec } = await import('../backend/src/abl.js'); return loadAblSpec() }\n",
      'backend/src/abl.js': 'export function loadAblSpec() { return null }\n',
    })
    const boundary = config()
    expect(checkArchitectureBoundaries(root, boundary).errors)
      .toEqual(expect.arrayContaining([expect.stringContaining('electron/main.cjs: unapproved privileged import')]))

    boundary.privileged.exceptions.push({
      file: 'electron/main.cjs', target: 'backend/src/abl.js',
      owner: 'Electron main read-only preview', removal: 'Move a read-only DTO to shared code.',
    })
    const approved = checkArchitectureBoundaries(root, boundary)
    expect(approved.errors).toEqual([])
    expect(approved.exceptionsUsed).toBe(1)

    const staleRoot = fixture({ 'electron/main.cjs': 'module.exports = {}\n' })
    expect(checkArchitectureBoundaries(staleRoot, boundary).errors)
      .toEqual(expect.arrayContaining([expect.stringContaining('stale privileged exception')]))
  })

  it('fails missing contract adoption and duplicate declarations, then accepts the adapter', () => {
    const boundary = config()
    boundary.adoptions.push({
      contract: 'shared/contracts/session.js',
      consumers: ['mobile/src/domain/session.ts'],
      forbidden: [{ file: 'mobile/src/domain/session.ts', patterns: ['export const SESSION_MODES = ['] }],
    })
    const root = fixture({
      'shared/contracts/session.js': "export const SESSION_MODES = ['live', 'solo']\n",
      'mobile/src/domain/session.ts': "export const SESSION_MODES = ['live']\n",
    })
    expect(checkArchitectureBoundaries(root, boundary).errors).toEqual(expect.arrayContaining([
      expect.stringContaining('must import canonical contract'),
      expect.stringContaining('duplicated contract declaration'),
    ]))

    fs.writeFileSync(path.join(root, 'mobile/src/domain/session.ts'),
      "export { SESSION_MODES } from '../../../shared/contracts/session.js'\n")
    expect(checkArchitectureBoundaries(root, boundary).errors).toEqual([])
  })

  it('requires owner and removal criteria on every exception', () => {
    const root = fixture({
      'electron/main.cjs': "async function preview() { return import('../backend/src/abl.js') }\n",
      'backend/src/abl.js': 'export function loadAblSpec() { return null }\n',
    })
    const boundary = config()
    boundary.privileged.exceptions.push({ file: 'electron/main.cjs', target: 'backend/src/abl.js', owner: 'Main' })
    expect(checkArchitectureBoundaries(root, boundary).errors)
      .toEqual(expect.arrayContaining([expect.stringContaining('needs file, target, owner, and removal criterion')]))
  })
})

describe('repository architecture registry', () => {
  it('keeps current consumers adopted and privileged exceptions owned', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const boundary = JSON.parse(fs.readFileSync(path.join(root, 'scripts/architecture-boundaries.config.json'), 'utf8'))
    expect(checkArchitectureBoundaries(root, boundary)).toMatchObject({ errors: [], exceptionsUsed: 8 })
  })
})
