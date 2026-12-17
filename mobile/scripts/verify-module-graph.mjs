// Check first-party runtime imports using Metro's native extension precedence.
// This is a conservative static guard, not a substitute for native startup tests.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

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
    const ast = ts.createSourceFile(file, fs.readFileSync(file,'utf8'), ts.ScriptTarget.Latest, true)
    const deps = []
    function visit(n) {
      let spec
      if (ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly) spec=n.moduleSpecifier
      else if (ts.isExportDeclaration(n) && !n.isTypeOnly) spec=n.moduleSpecifier
      else if (ts.isCallExpression(n) && (n.expression.kind===ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text==='require'))) spec=n.arguments[0]
      if (spec && ts.isStringLiteralLike(spec) && spec.text.startsWith('.')) {
        const target = resolve(file,spec.text,platform)
        if (target===file) throw Error('Metro '+platform+' self-import: '+rel(file)+' -> '+spec.text)
        if (sourceSet.has(target)) deps.push(target)
      }
      ts.forEachChild(n,visit)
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
