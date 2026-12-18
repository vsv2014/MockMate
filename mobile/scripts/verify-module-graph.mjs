// Check first-party runtime imports using Metro's native extension precedence.
// This is a conservative static guard, not a substitute for native startup tests.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const { parse } = createRequire(import.meta.url)('@babel/parser')

const root = fileURLToPath(new URL('../', import.meta.url))
const exists = p => { try { return fs.statSync(p).isFile() } catch { return false } }
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? walk(p) : /\.(tsx?|jsx?|mjs|cjs)$/.test(p) && !/\.(test|spec)\.[^.]+$|\.d\.ts$/.test(p) ? [p] : []
  })
}
const sources = [path.join(root, 'App.tsx'), ...walk(path.join(root, 'src'))]
const sourceSet = new Set(sources)
const rel = p => path.relative(root, p)
function resolve(from, spec, platform) {
  const base = path.resolve(path.dirname(from), spec)
  const exts = ['js', 'jsx', 'json', 'ts', 'tsx', 'mjs', 'cjs']
  const candidates = [base, ...exts.flatMap(ext => [base+'.'+platform+'.'+ext, base+'.native.'+ext, base+'.'+ext]),
    ...exts.flatMap(ext => [path.join(base,'index.'+platform+'.'+ext),path.join(base,'index.native.'+ext),path.join(base,'index.'+ext)])]
  const target = candidates.find(exists)
  if (!target) throw Error('Unresolved '+platform+' import '+rel(from)+' -> '+spec)
  return target
}
for (const platform of ['android','ios']) {
  const edges = new Map()
  for (const file of sources) {
    const ast = parse(fs.readFileSync(file,'utf8'), { sourceType: 'unambiguous', plugins: ['typescript', ...(file.endsWith('.tsx') || file.endsWith('.jsx') ? ['jsx'] : [])] })
    const deps = []
    function visit(n) {
      let spec
      if (n.type==='ImportDeclaration' && n.importKind!=='type') spec=n.source
      else if ((n.type==='ExportNamedDeclaration' || n.type==='ExportAllDeclaration') && n.exportKind!=='type') spec=n.source
      else if (n.type==='ImportExpression') spec=n.source
      else if (n.type==='CallExpression' && (n.callee.type==='Import' || (n.callee.type==='Identifier' && n.callee.name==='require'))) spec=n.arguments[0]
      if (spec?.type==='StringLiteral' && spec.value.startsWith('.')) {
        const target = resolve(file,spec.value,platform)
        if (target===file) throw Error('Metro '+platform+' self-import: '+rel(file)+' -> '+spec.value)
        if (sourceSet.has(target)) deps.push(target)
      }
      for (const value of Object.values(n)) {
        if (Array.isArray(value)) { for (const child of value) if (child?.type) visit(child) }
        else if (value?.type) visit(value)
      }
    }
    visit(ast)
    edges.set(file,deps)
  }
  const done=new Set(), active=new Set(), stack=[]
  function visit(file) {
    if (active.has(file)) throw Error('Metro '+platform+' import cycle: '+[...stack,file].map(rel).join(' -> '))
    if (done.has(file)) return
    active.add(file);stack.push(file)
    for (const dep of edges.get(file) || []) visit(dep)
    stack.pop();active.delete(file);done.add(file)
  }
  for(const file of sources) visit(file)
  const adapter=path.join(root,'src/domain/localRecordingAdapter.ts')
  const core=path.join(root,'src/domain/localRecordings.ts')
  if(resolve(adapter,'./localRecordings',platform)!==core) throw Error('Recording adapter does not resolve to core on '+platform)
  if(!edges.get(adapter)?.includes(core)) throw Error('Recording adapter core dependency missing')
  console.log('Metro '+platform+' first-party graph: '+sources.length+' modules; no self-imports or cycles; recording adapter resolves to core')
}
