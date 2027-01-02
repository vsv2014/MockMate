/**
 * The container image must contain every module the hosted backend reaches.
 *
 * The service imports `api/_lib/` and `shared/` alongside `backend/`, so the
 * build context is the repository root and the image must copy all three trees.
 * This test walks the real import graph from `backend/server.js` and fails if
 * any reachable module lives outside those trees — which would mean the image
 * is missing a file at runtime.
 *
 * It also asserts that the Dockerfile copies each tree that is actually needed.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const IMAGE_TREES = ['backend', 'api', 'shared']

const resolveLocal = (fromFile, spec) => {
  const base = path.resolve(path.dirname(fromFile), spec)
  for (const candidate of [base, `${base}.js`, `${base}.cjs`, `${base}.mjs`, path.join(base, 'index.js')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
  }
  return null
}

function walkImportGraph(entry) {
  const seen = new Set()
  const unresolved = []
  const visit = file => {
    if (seen.has(file)) return
    seen.add(file)
    let src
    try { src = fs.readFileSync(file, 'utf8') } catch { return }
    const re = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g
    let m
    while ((m = re.exec(src)) !== null) {
      const spec = m[1]
      if (!spec.startsWith('.')) continue
      const resolved = resolveLocal(file, spec)
      if (!resolved) { unresolved.push({ from: path.relative(ROOT, file), spec }); continue }
      visit(resolved)
    }
  }
  visit(entry)
  return { modules: seen, unresolved }
}

describe('backend container packaging', () => {
  const { modules, unresolved } = walkImportGraph(path.join(ROOT, 'backend/server.js'))

  it('resolves every relative import the backend makes', () => {
    expect(unresolved).toEqual([])
  })

  it('reaches modules only from the three trees the image copies', () => {
    const outside = [...modules]
      .map(f => path.relative(ROOT, f))
      .filter(f => !IMAGE_TREES.some(t => f === t || f.startsWith(`${t}${path.sep}`)))
    expect(outside).toEqual([])
  })

  it('actually reaches shared and api code (not a backend-only service)', () => {
    const trees = new Set([...modules].map(f => path.relative(ROOT, f).split(path.sep)[0]))
    expect(trees).toContain('backend')
    expect(trees).toContain('shared')
    expect(trees).toContain('api')
  })

  it('copies every tree the backend needs in the Dockerfile', () => {
    const dockerfile = fs.readFileSync(path.join(ROOT, 'backend/Dockerfile'), 'utf8')
    for (const tree of ['backend', 'api', 'shared']) {
      expect(dockerfile).toContain(`COPY ${tree} ./${tree}`)
    }
  })

  it('installs both lockfiles so the image matches the repository', () => {
    const dockerfile = fs.readFileSync(path.join(ROOT, 'backend/Dockerfile'), 'utf8')
    expect(dockerfile).toMatch(/npm ci/)
    expect(dockerfile).toMatch(/npm --prefix backend ci/)
    expect(fs.existsSync(path.join(ROOT, 'package-lock.json'))).toBe(true)
    expect(fs.existsSync(path.join(ROOT, 'backend/package-lock.json'))).toBe(true)
  })

  it('keeps secrets and local state out of the image', () => {
    const ignore = fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf8')
    expect(ignore).toMatch(/^\.env$/m)
    expect(ignore).toMatch(/^node_modules$/m)
    expect(ignore).toMatch(/^\.git$/m)
  })

  it('keeps dotenv startup banners off stderr so clean boots do not log false errors', () => {
    const server = fs.readFileSync(path.join(ROOT, 'backend/server.js'), 'utf8')
    expect(server).toMatch(/dotenv\.config\(\{[^}]*\bquiet:\s*true\b/s)
    const railway = fs.readFileSync(path.join(ROOT, 'railway.toml'), 'utf8')
    expect(railway).toMatch(/DOTENV_QUIET\s*=\s*"true"/)
    const dockerfile = fs.readFileSync(path.join(ROOT, 'backend/Dockerfile'), 'utf8')
    expect(dockerfile).toMatch(/DOTENV_QUIET=true/)
  })

  it('keeps warnings off stderr in hosted code (Railway logs stderr as error)', () => {
    const walk = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry => {
      const rel = path.join(dir, entry.name)
      if (entry.isDirectory()) return walk(rel)
      return /\.(js|cjs|mjs)$/.test(entry.name) && !entry.name.includes('.test.') ? [rel] : []
    })
    const files = [...walk('backend/src'), ...walk('api'), ...walk('shared'), 'backend/server.js', 'backend/server-entry.cjs']
    const offenders = files.filter(f => /console\.warn\s*\(/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')))
    expect(offenders).toEqual([])
  })

  it('installs fatal/warning handlers and the hosted warn reroute before route modules', () => {
    const server = fs.readFileSync(path.join(ROOT, 'backend/server.js'), 'utf8')
    expect(server).toMatch(/process\.on\('unhandledRejection'/)
    expect(server).toMatch(/process\.on\('uncaughtException'/)
    expect(server).toMatch(/process\.on\('warning'/)
    const routingAt = server.indexOf('./src/consoleRouting.js')
    expect(routingAt).toBeGreaterThan(-1)
    expect(routingAt).toBeLessThan(server.search(/from '\.\/src\/routes\//))
    const dockerfile = fs.readFileSync(path.join(ROOT, 'backend/Dockerfile'), 'utf8')
    expect(dockerfile).toMatch(/NODE_OPTIONS=--no-warnings/)
    expect(server).toMatch(/createErrorHandler\(\)/)
    const railway = fs.readFileSync(path.join(ROOT, 'railway.toml'), 'utf8')
    expect(railway).toMatch(/NODE_OPTIONS\s*=\s*"--no-warnings"/)
  })

  it('keeps previously-silent failure paths loud', () => {
    const readRel = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')
    expect(readRel('backend/src/routes/auth.js')).not.toMatch(/catch\s*\{\s*res\.json\(\{\s*ok:\s*true/)
    expect(readRel('backend/src/commercialService.js')).not.toMatch(/\.catch\(\(\) => \{\}\)/)
    expect(readRel('api/_lib/jobs.js')).not.toMatch(/\.catch\(\(\) => \[\]\)/)
    expect(readRel('backend/src/partnerStore.js')).not.toMatch(/\.lean\(\)\.catch\(/)
    for (const rel of ['backend/src/routes/agentCall.js', 'backend/src/routes/institutional.js', 'backend/src/routes/reactiveResume.js', 'backend/src/routes/commercial.js', 'backend/src/routes/sproutsJobs.js']) {
      expect(readRel(rel)).toMatch(/logEvent\(/)
    }
  })
})
