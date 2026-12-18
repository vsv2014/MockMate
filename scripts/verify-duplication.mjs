#!/usr/bin/env node
// Fail on new cross-file source duplication, not on pairs already in the merge
// base. Exact files use byte hashes; blocks use eight normalized source lines.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SOURCE = /\.(?:[cm]?js|jsx|ts|tsx)$/
const SKIPPED_DIRECTORIES = new Set([
  'node_modules', 'dist', 'build', 'release', 'coverage', 'artifacts', '__pycache__',
])
const BUDGET_KEYS = [
  'newExactFilePairs', 'newBlockPairs',
  'approvedExactFilePairs', 'approvedBlockPairs',
]
const posix = value => String(value || '').replaceAll(path.sep, '/').replace(/^\.\//, '')
const digest = content => createHash('sha256').update(content).digest('hex')
const contentBuffer = value => Buffer.isBuffer(value) ? value : Buffer.from(String(value))
const pairKey = (kind, hash, files) => `${kind}\0${hash}\0${[...files].sort().join('\0')}`

export function normalizeSourceLines(value) {
  const source = contentBuffer(value).toString('utf8').replace(/^\uFEFF/, '')
  const lines = []
  source.split(/\r\n?|\n/).forEach((line, index) => {
    // Preserve internal whitespace because it can be significant inside literals.
    const text = line.trim()
    // Comments and blank lines do not make executable duplication look unique.
    if (!text || /^(?:\/\/|\/\*|\*)/.test(text)) return
    lines.push({ text, line: index + 1 })
  })
  return lines
}

function addPair(pairs, kind, hash, left, right) {
  if (left.file === right.file) return
  const ordered = [left, right].sort((a, b) => a.file.localeCompare(b.file))
  const files = ordered.map(item => item.file)
  const key = pairKey(kind, hash, files)
  if (pairs.has(key)) return
  pairs.set(key, {
    kind,
    hash,
    files,
    locations: ordered.map(item => `${item.file}:${item.startLine}`),
  })
}

function exactFilePairs(files) {
  const groups = new Map()
  for (const [filename, value] of files) {
    const hash = digest(contentBuffer(value))
    if (!groups.has(hash)) groups.set(hash, [])
    groups.get(hash).push({ file: posix(filename), startLine: 1 })
  }
  const pairs = new Map()
  for (const [hash, occurrences] of groups) {
    occurrences.sort((a, b) => a.file.localeCompare(b.file))
    for (let left = 0; left < occurrences.length; left += 1) {
      for (let right = left + 1; right < occurrences.length; right += 1) {
        addPair(pairs, 'exact-file', hash, occurrences[left], occurrences[right])
      }
    }
  }
  return pairs
}

function blockPairs(files, blockLines) {
  const groups = new Map()
  for (const [filename, value] of files) {
    const file = posix(filename)
    const lines = normalizeSourceLines(value)
    for (let index = 0; index <= lines.length - blockLines; index += 1) {
      const block = lines.slice(index, index + blockLines)
      const hash = digest(block.map(item => item.text).join('\n'))
      if (!groups.has(hash)) groups.set(hash, [])
      groups.get(hash).push({ file, startLine: block[0].line, endLine: block.at(-1).line })
    }
  }
  const pairs = new Map()
  for (const [hash, occurrences] of groups) {
    occurrences.sort((a, b) => a.file.localeCompare(b.file) || a.startLine - b.startLine)
    for (let left = 0; left < occurrences.length; left += 1) {
      for (let right = left + 1; right < occurrences.length; right += 1) {
        addPair(pairs, 'block', hash, occurrences[left], occurrences[right])
      }
    }
  }
  return pairs
}

function validateConfig(config) {
  const errors = []
  if (config.version !== 1) errors.push('duplication config version must be 1')
  // Larger windows or unapproved headroom can bypass the agreed policy.
  if (config.blockLines !== 8) errors.push('duplication blockLines must remain 8')
  for (const key of BUDGET_KEYS) {
    if (!Number.isInteger(config.budget?.[key]) || config.budget[key] < 0) {
      errors.push(`duplication budget.${key} must be a non-negative integer`)
    }
  }
  for (const key of ['newExactFilePairs', 'newBlockPairs']) {
    if (Number.isInteger(config.budget?.[key]) && config.budget[key] > 0) {
      errors.push(`duplication budget.${key} must remain 0; register an owned allowance instead`)
    }
  }
  const allowKeys = new Set()
  for (const [index, entry] of (config.allow || []).entries()) {
    const label = `duplication allow[${index}]`
    if (!['exact-file', 'block'].includes(entry.kind)) errors.push(`${label} has invalid kind`)
    if (!Array.isArray(entry.files) || entry.files.length !== 2) {
      errors.push(`${label} needs exactly two files`)
    }
    const files = Array.isArray(entry.files) ? entry.files.map(posix).sort() : []
    if (files.length === 2 && files[0] === files[1]) errors.push(`${label} files must differ`)
    if (!/^[a-f0-9]{64}$/.test(entry.hash || '')) errors.push(`${label} needs a SHA-256 hash`)
    for (const field of ['owner', 'reason', 'removal']) {
      if (!String(entry[field] || '').trim()) errors.push(`${label} needs ${field}`)
    }
    if (entry.kind && files.length === 2 && entry.hash) {
      const key = pairKey(entry.kind, entry.hash, files)
      if (allowKeys.has(key)) errors.push(`${label} duplicates another allowance`)
      allowKeys.add(key)
    }
  }
  return errors
}

/**
 * Compare complete current/base file maps. Maps contain relative POSIX paths and
 * Buffer/string contents. Only pairs absent from the base are budgeted.
 */
export function checkDuplicationBudget(currentFiles, baseFiles, config) {
  const configErrors = validateConfig(config)
  if (configErrors.length) {
    return {
      errors: configErrors,
      newFindings: [], unapproved: [], approved: [],
      counts: { exactFile: 0, block: 0, approvedExactFile: 0, approvedBlock: 0 },
      scannedFiles: currentFiles.size,
      baseFiles: baseFiles.size,
    }
  }

  const current = new Map([
    ...exactFilePairs(currentFiles),
    ...blockPairs(currentFiles, config.blockLines),
  ])
  const base = new Map([
    ...exactFilePairs(baseFiles),
    ...blockPairs(baseFiles, config.blockLines),
  ])
  const newFindings = [...current.entries()]
    .filter(([key]) => !base.has(key))
    .map(([, finding]) => finding)
    .sort((a, b) => a.kind.localeCompare(b.kind)
      || a.files.join('/').localeCompare(b.files.join('/')) || a.hash.localeCompare(b.hash))

  const allowances = new Map()
  for (const entry of config.allow || []) {
    const files = entry.files.map(posix).sort()
    allowances.set(pairKey(entry.kind, entry.hash, files), entry)
  }
  const usedAllowances = new Set()
  const unapproved = []
  const approved = []
  for (const finding of newFindings) {
    const key = pairKey(finding.kind, finding.hash, finding.files)
    const allowance = allowances.get(key)
    if (allowance) {
      finding.allowance = allowance
      approved.push(finding)
      usedAllowances.add(key)
    } else {
      unapproved.push(finding)
    }
  }
  const errors = [...configErrors]
  for (const [key, entry] of allowances) {
    if (!usedAllowances.has(key)) {
      errors.push(`stale duplication allowance ${entry.kind} ${entry.files.map(posix).sort().join(' <-> ')}; remove it`)
    }
  }

  const count = (findings, kind) => findings.filter(finding => finding.kind === kind).length
  const counts = {
    exactFile: count(unapproved, 'exact-file'),
    block: count(unapproved, 'block'),
    approvedExactFile: count(approved, 'exact-file'),
    approvedBlock: count(approved, 'block'),
  }
  const budget = config.budget
  if (counts.exactFile > budget.newExactFilePairs) {
    errors.push(`new exact-file duplicate pairs ${counts.exactFile} exceed budget ${budget.newExactFilePairs}`)
  }
  if (counts.block > budget.newBlockPairs) {
    errors.push(`new eight-line block pairs ${counts.block} exceed budget ${budget.newBlockPairs}`)
  }
  if (counts.approvedExactFile > budget.approvedExactFilePairs) {
    errors.push(`approved exact-file pairs ${counts.approvedExactFile} exceed budget ${budget.approvedExactFilePairs}`)
  }
  if (counts.approvedBlock > budget.approvedBlockPairs) {
    errors.push(`approved block pairs ${counts.approvedBlock} exceed budget ${budget.approvedBlockPairs}`)
  }
  return {
    errors: [...new Set(errors)].sort(),
    newFindings,
    unapproved,
    approved,
    counts,
    scannedFiles: currentFiles.size,
    baseFiles: baseFiles.size,
  }
}

function isScannable(filename) {
  return SOURCE.test(filename)
}

function walk(directory, output) {
  if (!fs.existsSync(directory)) return
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SKIPPED_DIRECTORIES.has(entry.name)) continue
    const filename = path.join(directory, entry.name)
    if (entry.isDirectory()) walk(filename, output)
    else if (entry.isFile() && isScannable(entry.name)) output.push(filename)
  }
}

export function scanWorkingFiles(root, config) {
  const files = new Map()
  const candidates = []
  for (const directory of config.scanRoots || []) {
    const target = path.join(root, directory)
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) walk(target, candidates)
  }
  candidates.push(...(config.entries || []).map(entry => path.join(root, entry)))
  for (const filename of candidates) {
    if (!fs.existsSync(filename) || !fs.statSync(filename).isFile()) continue
    const relative = posix(path.relative(root, filename))
    if (isScannable(relative)) files.set(relative, fs.readFileSync(filename))
  }
  return new Map([...files.entries()].sort(([a], [b]) => a.localeCompare(b)))
}

function git(root, args, options = {}) {
  const output = execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  })
  return Buffer.isBuffer(output) ? output : output.trim()
}

function commitFor(root, ref) {
  try {
    return git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  } catch {
    return ''
  }
}

export function resolveBaseCommit(root, requested = '') {
  const candidates = requested
    ? [requested]
    : [
      ...(process.env.GITHUB_BASE_REF ? [`origin/${process.env.GITHUB_BASE_REF}`, process.env.GITHUB_BASE_REF] : []),
      'origin/main', 'main',
    ]
  for (const candidate of candidates) {
    const commit = commitFor(root, candidate)
    if (!commit) continue
    const base = git(root, ['merge-base', commit, 'HEAD'])
    if (base) return base
  }
  throw new Error(`Cannot resolve a merge base${requested ? ` for ${requested}` : ''}; pass --base <ref> with fetch-depth: 0`)
}

function readBaseFiles(root, commit, config) {
  const pathspec = [...(config.scanRoots || []), ...(config.entries || [])]
  const tree = git(root, ['ls-tree', '-r', '-z', commit, '--', ...pathspec], { encoding: null })
  const records = []
  for (const record of tree.toString('utf8').split('\0')) {
    if (!record) continue
    const tab = record.indexOf('\t')
    const [mode, type, oid] = record.slice(0, tab).split(' ')
    const filename = posix(record.slice(tab + 1))
    if (type === 'blob' && mode !== '120000' && isScannable(filename)) records.push({ filename, oid })
  }
  if (!records.length) return new Map()
  const output = execFileSync('git', ['cat-file', '--batch'], {
    cwd: root,
    input: `${records.map(record => record.oid).join('\n')}\n`,
    encoding: null,
    maxBuffer: 512 * 1024 * 1024,
  })
  const files = new Map()
  let offset = 0
  for (const record of records) {
    const newline = output.indexOf(0x0a, offset)
    if (newline < 0) throw new Error(`Invalid git cat-file response for ${record.filename}`)
    const header = output.toString('utf8', offset, newline)
    const match = /^([a-f0-9]+) blob (\d+)$/.exec(header)
    if (!match) throw new Error(`Cannot read base file ${record.filename}: ${header}`)
    const size = Number(match[2])
    const start = newline + 1
    files.set(record.filename, Buffer.from(output.subarray(start, start + size)))
    offset = start + size + 1
  }
  return files
}

export function runDuplicationCheck(root, requestedBase = '') {
  root = path.resolve(root)
  const config = JSON.parse(fs.readFileSync(path.join(root, 'scripts/duplication-budget.config.json'), 'utf8'))
  const base = resolveBaseCommit(root, requestedBase)
  const currentFiles = scanWorkingFiles(root, config)
  const baseFiles = readBaseFiles(root, base, config)
  return { ...checkDuplicationBudget(currentFiles, baseFiles, config), base }
}

function usage() {
  console.log('Usage: node scripts/verify-duplication.mjs [--base <ref>] [--root <directory>]')
  console.log('Defaults to the merge base with origin/$GITHUB_BASE_REF, origin/main, or main.')
}

function main() {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) { usage(); return }
  let base = ''
  let root = fileURLToPath(new URL('..', import.meta.url))
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--base') base = args[++index] || ''
    else if (args[index] === '--root') root = path.resolve(args[++index] || '.')
    else throw new Error(`Unknown argument: ${args[index]}`)
  }
  const result = runDuplicationCheck(root, base)
  for (const finding of result.newFindings) {
    const approved = result.approved.includes(finding)
    console.error(`[duplication] ${approved ? 'approved' : 'UNAPPROVED'} new ${finding.kind} pair ${finding.hash.slice(0, 12)}: ${finding.files.join(' <-> ')} at ${finding.locations.join(', ')}`)
  }
  for (const error of result.errors) console.error(`[duplication] ${error}`)
  if (result.errors.length) { process.exitCode = 1; return }
  console.log(`Duplication budget: ${result.scannedFiles} files compared with ${result.base}; ${result.counts.exactFile} unapproved exact-file pairs, ${result.counts.block} unapproved block pairs, ${result.approved.length} approved new pairs.`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (error) {
    console.error(`[duplication] ${error.message}`)
    process.exitCode = 1
  }
}
