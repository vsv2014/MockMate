// Check first-party runtime imports using Metro's native extension precedence.
// Reachable shared/ modules are part of the mobile graph too. This is a
// conservative static guard, not a substitute for native startup tests.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builtinModules, createRequire } from 'node:module'

const { parse } = createRequire(import.meta.url)('@babel/parser')
const root = fileURLToPath(new URL('../', import.meta.url))
const workspaceRoot = path.resolve(root, '..')
const mobileSourceRoot = path.join(root, 'src')
const sharedRoot = path.join(workspaceRoot, 'shared')
const appFile = path.join(root, 'App.tsx')
const exists = p => { try { return fs.statSync(p).isFile() } catch { return false } }
const inside = (parent, file) => {
  const relative = path.relative(parent, file)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}
const rel = p => path.relative(workspaceRoot, p)
function walk(dir) {
  if (!exists(dir) && !fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) return []
    const filename = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(filename) : /\.(tsx?|jsx?|mjs|cjs)$/.test(entry.name) && !/\.(test|spec)\.[^.]+$|\.d\.ts$/.test(entry.name) ? [filename] : []
  })
}
const initialSources = [appFile, ...walk(mobileSourceRoot)]
const builtins = new Set(builtinModules.flatMap(name => [name, `node:${name}`]))
function isBuiltin(spec) {
  if (builtins.has(spec)) return true
  const bare = spec.replace(/^node:/, '')
  return builtinModules.some(name => bare.startsWith(`${name}/`))
}
function resolve(from, spec, platform) {
  const base = path.resolve(path.dirname(from), spec)
  const exts = ['js', 'jsx', 'json', 'ts', 'tsx', 'mjs', 'cjs']
  const candidates = [base, ...exts.flatMap(ext => [base + '.' + platform + '.' + ext, base + '.native.' + ext, base + '.' + ext]),
    ...exts.flatMap(ext => [path.join(base, 'index.' + platform + '.' + ext), path.join(base, 'index.native.' + ext), path.join(base, 'index.' + ext)])]
  const target = candidates.find(exists)
  if (!target) throw Error('Unresolved ' + platform + ' import ' + rel(from) + ' -> ' + spec)
  return target
}

for (const platform of ['android', 'ios']) {
  const edges = new Map()
  const visited = new Set()
  const platformSources = new Set(initialSources)

  function collect(file) {
    if (visited.has(file)) return
    visited.add(file)
    const ast = parse(fs.readFileSync(file, 'utf8'), {
      sourceType: 'unambiguous',
      plugins: ['typescript', ...(file.endsWith('.tsx') || file.endsWith('.jsx') ? ['jsx'] : [])],
    })
    const deps = []
    function visit(node) {
      if (!node || typeof node !== 'object') return
      let spec
      if (node.type === 'ImportDeclaration' && node.importKind !== 'type') spec = node.source
      else if ((node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.exportKind !== 'type') spec = node.source
      else if (node.type === 'ImportExpression') spec = node.source
      else if (node.type === 'CallExpression' && (node.callee?.type === 'Import' || (node.callee?.type === 'Identifier' && node.callee.name === 'require'))) spec = node.arguments?.[0]
      if (spec?.type === 'StringLiteral') {
        const value = spec.value
        if (isBuiltin(value)) throw Error(`Privileged Node import in ${platform} runtime: ${rel(file)} -> ${value}`)
        if (value.startsWith('.')) {
          const target = resolve(file, value, platform)
          if (target === file) throw Error('Metro ' + platform + ' self-import: ' + rel(file) + ' -> ' + value)
          const mobileFile = target === appFile || inside(mobileSourceRoot, target)
          const sharedFile = inside(sharedRoot, target)
          if (!mobileFile && !sharedFile) {
            throw Error(`Outside mobile/shared runtime import in ${platform}: ${rel(file)} -> ${value} (${rel(target)})`)
          }
          platformSources.add(target)
          deps.push(target)
          collect(target)
        }
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
          for (const child of value) if (child?.type) visit(child)
        } else if (value?.type) visit(value)
      }
    }
    visit(ast)
    edges.set(file, deps)
  }

  for (const file of initialSources) collect(file)

  const done = new Set(), active = new Set(), stack = []
  function visitCycle(file) {
    if (active.has(file)) throw Error('Metro ' + platform + ' import cycle: ' + [...stack, file].map(rel).join(' -> '))
    if (done.has(file)) return
    active.add(file); stack.push(file)
    for (const dep of edges.get(file) || []) visitCycle(dep)
    stack.pop(); active.delete(file); done.add(file)
  }
  for (const file of platformSources) visitCycle(file)

  const adapter = path.join(root, 'src/domain/localRecordingAdapter.ts')
  const core = path.join(root, 'src/domain/localRecordings.ts')
  if (resolve(adapter, './localRecordings', platform) !== core) throw Error('Recording adapter does not resolve to core on ' + platform)
  if (!edges.get(adapter)?.includes(core)) throw Error('Recording adapter core dependency missing')
  const sharedCount = [...platformSources].filter(file => inside(sharedRoot, file)).length
  console.log(`Metro ${platform} first-party graph: ${platformSources.size} modules (${sharedCount} shared); no self-imports, cycles, privileged Node imports, or outside-root edges; recording adapter resolves to core`)
}
