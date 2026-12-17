import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const RESERVED_SEGMENTS = new Set(['commercial-skill', 'commercial-skills', 'private-commercial'])
const EXCLUDED_DIRECTORIES = new Set(['.git', 'node_modules', '.cache', '.next', '.vite'])
const PACKAGED_ROOTS = new Set(['src', 'public', 'assets', 'electron', 'api', 'shared', 'arch', 'backend'])
const projects = ['package-lock.json', 'backend/package-lock.json', 'mobile/package-lock.json']
const normalize = path => path.split(sep).join('/')

export function forbiddenPath(path) {
  return path.split(/[\\/]/).some(segment => {
    const lower = segment.toLowerCase()
    const base = lower.replace(/\.[^.]*$/, '')
    return RESERVED_SEGMENTS.has(lower) || RESERVED_SEGMENTS.has(base)
      || (lower.startsWith('.env') && lower !== '.env.example' && (lower === '.env' || lower.startsWith('.env.')))
      || /\.(?:pem|pfx|p12|key|sqlite|sqlite3|db|log)$/i.test(lower)
      || lower === 'skill.md'
  })
}

export function checkDependencyLock(lock) {
  return Object.entries(lock.packages || {}).filter(([path, pkg]) => path && (
    pkg.link || (pkg.resolved && !/^https:\/\/registry\.npmjs\.org\//.test(pkg.resolved))
  )).map(([path]) => path)
}

export function verifyBoundary(directory, { dist = false, asar = null } = {}) {
  const violations = []
  const tracked = new Set(execFileSync('git', ['ls-files', '-z'], { cwd: directory }).toString().split('\0').filter(Boolean))
  function scan(folder, visit) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory() && EXCLUDED_DIRECTORIES.has(entry.name)) continue
      const path = join(folder, entry.name)
      const rel = normalize(relative(directory, path))
      visit(rel, entry)
      if (entry.isDirectory()) scan(path, visit)
    }
  }
  const pkg = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
  if (pkg.license !== 'MIT') violations.push('package.json must keep the public-core license as MIT')
  if (readFileSync(join(directory, 'LICENSE'), 'utf8').split(/\r?\n/, 1)[0] !== 'MIT License') violations.push('LICENSE must contain the root MIT license')
  const buildSurface = JSON.stringify({ files: pkg.build?.files, extraFiles: pkg.build?.extraFiles, extraResources: pkg.build?.extraResources, npmFiles: pkg.files })
  for (const segment of RESERVED_SEGMENTS) {
    if (buildSurface.toLowerCase().includes(segment)) violations.push('package/build config references a reserved private path')
  }
  for (const project of projects) {
    for (const path of checkDependencyLock(JSON.parse(readFileSync(join(directory, project), 'utf8')))) {
      violations.push(project + ': non-registry or linked dependency ' + path)
    }
  }
  scan(directory, (rel, entry) => {
    const firstParty = PACKAGED_ROOTS.has(rel.split('/')[0])
    // The workspace path check also rejects ignored/untracked private names.
    if (rel.split('/').some(segment => RESERVED_SEGMENTS.has(segment.toLowerCase().replace(/\.[^.]*$/, '')))) violations.push(rel)
    if (!firstParty) return
    if (forbiddenPath(rel)) violations.push(rel)
    if (entry.isSymbolicLink()) violations.push('linked first-party input: ' + rel)
    if (entry.isFile() && !tracked.has(rel)) violations.push('untracked first-party input: ' + rel)
  })
  if (dist || asar) {
    if (!existsSync(join(directory, 'dist', 'index.html'))) violations.push('missing dist/index.html')
    else scan(join(directory, 'dist'), (rel, entry) => {
      const name = rel.slice('dist/'.length)
      if (forbiddenPath(name) || entry.isSymbolicLink() || /\.map$/i.test(name)) violations.push(rel)
      if (!entry.isFile()) return
      if (name === 'index.html' || name.startsWith('assets/')) return
      if (!tracked.has('public/' + name) || !readFileSync(join(directory, rel)).equals(readFileSync(join(directory, 'public', name)))) {
        violations.push('unexpected or changed public output: ' + rel)
      }
    })
  }
  if (asar) {
    const { listPackage } = createRequire(join(directory, 'package.json'))('@electron/asar')
    for (const path of listPackage(asar)) {
      const name = path.replace(/^[\\/]+/, '').replaceAll('\\', '/')
      if (name.startsWith('node_modules/')) continue
      if (forbiddenPath(name) || /\.map$/i.test(name)) violations.push('packaged path: ' + name)
      const first = name.split('/')[0]
      if (PACKAGED_ROOTS.has(first) && !tracked.has(name) && ![...tracked].some(p => p.startsWith(name + '/'))) {
        violations.push('untracked packaged input: ' + name)
      }
      if (first === 'dist' && !existsSync(join(directory, name))) violations.push('unexpected packaged output: ' + name)
    }
  }
  return [...new Set(violations)].sort()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const asarIndex = args.indexOf('--asar')
  if (asarIndex !== -1 && !args[asarIndex + 1]) throw new Error('--asar requires an app.asar path')
  const violations = verifyBoundary(root, { dist: args.includes('--dist'), asar: asarIndex === -1 ? null : args[asarIndex + 1] })
  if (violations.length) {
    console.error('Public-boundary verification failed:')
    for (const violation of violations) console.error('- ' + violation)
    process.exitCode = 1
  } else console.log('Public-boundary verification passed: tracked first-party inputs, registry lockfiles and requested build outputs.')
}
