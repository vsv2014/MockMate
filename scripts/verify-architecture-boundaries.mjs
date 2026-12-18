#!/usr/bin/env node
// Static first-party architecture gates. Runtime/package boundaries still require
// the existing Vite, Metro, public-boundary, and packaged-app verification.
import fs from 'node:fs'
import path from 'node:path'
import { builtinModules, createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { parse } = require('@babel/parser')
const SOURCE = /\.(?:[cm]?js|jsx|ts|tsx)$/
const TEST = /\.(?:test|spec)\.[^.]+$|\.d\.ts$/
const BUILTINS = new Set(builtinModules.flatMap(name => [name, `node:${name}`]))
const posix = value => String(value || '').replaceAll(path.sep, '/').replace(/^\.\//, '')
const relative = (root, file) => posix(path.relative(root, file))
const matches = (value, patterns) => patterns.some(pattern => pattern.endsWith('/')
  ? value.startsWith(pattern)
  : value === pattern)

function walk(directory, output = []) {
  if (!fs.existsSync(directory)) return output
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const filename = path.join(directory, entry.name)
    if (entry.isDirectory()) walk(filename, output)
    else if (SOURCE.test(entry.name) && !TEST.test(entry.name)) output.push(filename)
  }
  return output
}

function importsIn(filename) {
  const ast = parse(fs.readFileSync(filename, 'utf8'), {
    sourceType: 'unambiguous',
    plugins: ['typescript', 'jsx'],
  })
  const imports = []
  function visit(node) {
    if (!node || typeof node !== 'object') return
    let spec = null
    if (node.type === 'ImportDeclaration' && node.importKind !== 'type') spec = node.source
    else if ((node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration')
      && node.exportKind !== 'type') spec = node.source
    else if (node.type === 'ImportExpression') spec = node.source
    else if (node.type === 'CallExpression') {
      if (node.callee?.type === 'Import') spec = node.arguments?.[0]
      else if (node.callee?.type === 'Identifier' && node.callee.name === 'require') spec = node.arguments?.[0]
    }
    if (spec?.type === 'StringLiteral') imports.push(spec.value)
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) {
          if (child?.type) visit(child)
        }
      } else if (value?.type) {
        visit(value)
      }
    }
  }
  visit(ast)
  return imports
}

function resolveImport(root, filename, spec) {
  if (!spec.startsWith('.')) return null
  const base = path.resolve(path.dirname(filename), spec)
  const extensions = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'json']
  const candidates = [base, ...extensions.map(ext => `${base}.${ext}`),
    ...extensions.map(ext => path.join(base, `index.${ext}`))]
  const target = candidates.find(candidate => {
    try { return fs.statSync(candidate).isFile() } catch { return false }
  }) || base
  return relative(root, target)
}

function isBuiltin(spec) {
  if (BUILTINS.has(spec)) return true
  const bare = spec.replace(/^node:/, '')
  return builtinModules.some(name => bare.startsWith(`${name}/`))
}

function validateConfig(config) {
  const errors = []
  for (const [index, exception] of (config.privileged?.exceptions || []).entries()) {
    if (!exception.file || !exception.target || !String(exception.owner || '').trim()
      || !String(exception.removal || '').trim()) {
      errors.push(`privileged exception ${index + 1} needs file, target, owner, and removal criterion`)
    }
  }
  return errors
}

export function checkArchitectureBoundaries(root, config) {
  root = path.resolve(root)
  const errors = validateConfig(config)
  const adoptions = config.adoptions || []
  const privileged = config.privileged || {}
  const implementations = privileged.implementationRoots || []
  const nodeTrustedRoots = privileged.nodeTrustedRoots || []
  const nodeTrustedEntries = privileged.nodeTrustedEntries || []
  const targetPatterns = privileged.targetPatterns || []
  const exceptions = privileged.exceptions || []
  const usedExceptions = new Set()

  const files = (privileged.scanRoots || []).flatMap(directory => walk(path.join(root, directory)))
    .concat((privileged.entries || []).map(entry => path.join(root, entry)).filter(file => fs.existsSync(file)))
  const uniqueFiles = [...new Set(files)]
  const imports = new Map()
  for (const filename of uniqueFiles) {
    try { imports.set(filename, importsIn(filename)) }
    catch (error) { errors.push(`${relative(root, filename)}: parse failed: ${error.message}`) }
  }

  for (const adoption of adoptions) {
    const contract = posix(adoption.contract)
    if (!fs.existsSync(path.join(root, contract))) errors.push(`missing canonical contract ${contract}`)
    for (const consumer of adoption.consumers || []) {
      const filename = path.join(root, consumer)
      if (!fs.existsSync(filename)) {
        errors.push(`missing contract consumer ${consumer}`)
        continue
      }
      const specs = imports.get(filename) || importsIn(filename)
      if (!specs.some(spec => resolveImport(root, filename, spec) === contract)) {
        errors.push(`${consumer}: must import canonical contract ${contract}`)
      }
    }
    for (const rule of adoption.forbidden || []) {
      const filename = path.join(root, rule.file)
      if (!fs.existsSync(filename)) continue
      const source = fs.readFileSync(filename, 'utf8')
      for (const pattern of rule.patterns || []) {
        if (source.includes(pattern)) errors.push(`${rule.file}: duplicated contract declaration: ${pattern}`)
      }
    }
  }

  function allowedException(source, target) {
    const index = exceptions.findIndex(exception => exception.file === source
      && matches(target, [exception.target]) && String(exception.owner || '').trim()
      && String(exception.removal || '').trim())
    if (index === -1) return false
    usedExceptions.add(index)
    return true
  }

  for (const filename of uniqueFiles) {
    const source = relative(root, filename)
    const implementation = matches(source, implementations)
    const nodeTrusted = implementation || matches(source, nodeTrustedRoots) || nodeTrustedEntries.includes(source)
    // Renderer, native application code, and shared runtime modules are untrusted
    // even when a similarly named directory also contains operator scripts.
    const untrustedRuntime = /^(?:src\/|shared\/|mobile\/)/.test(source) && !source.startsWith('mobile/scripts/')
    for (const spec of imports.get(filename) || []) {
      const target = resolveImport(root, filename, spec)
      if (isBuiltin(spec) && !nodeTrusted) {
        errors.push(`${source}: privileged Node import '${spec}' is forbidden in this runtime`)
      }
      if (!target) {
        if (untrustedRuntime && (/^(?:backend|api|electron)(?:\/|$)/.test(spec)
          || matches(spec, targetPatterns))) {
          if (!allowedException(source, spec)) {
            errors.push(`${source}: unapproved privileged package import '${spec}'`)
          }
        }
        continue
      }
      const crossRuntime = /^(?:backend|api|electron)\//.test(target)
      const privilegedTarget = matches(target, targetPatterns)
      if ((untrustedRuntime && crossRuntime) || (privilegedTarget && !implementation)) {
        if (!allowedException(source, target)) {
          errors.push(`${source}: unapproved privileged import '${spec}' -> ${target}`)
        }
      }
    }
  }

  exceptions.forEach((exception, index) => {
    if (!usedExceptions.has(index) && exception.file && exception.target
      && String(exception.owner || '').trim() && String(exception.removal || '').trim()) {
      errors.push(`stale privileged exception ${exception.file} -> ${exception.target}; remove it or restore the owned import`)
    }
  })

  return {
    errors: [...new Set(errors)].sort(),
    files: uniqueFiles.length,
    adoptions: adoptions.length,
    exceptionsUsed: usedExceptions.size,
  }
}

function main() {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const config = JSON.parse(fs.readFileSync(path.join(root, 'scripts/architecture-boundaries.config.json'), 'utf8'))
  const result = checkArchitectureBoundaries(root, config)
  if (result.errors.length) {
    for (const error of result.errors) console.error(`[architecture] ${error}`)
    process.exitCode = 1
    return
  }
  console.log(`Architecture boundaries: ${result.files} modules, ${result.adoptions} canonical contracts, ${result.exceptionsUsed} owned privileged exceptions; no duplicated contract declarations or unapproved imports.`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
