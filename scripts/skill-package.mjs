// Agent Skills packaging pipeline: validate, build, and package skills.
//
// Canonical source: skills/<skill-name>/  (Agent Skills spec: https://agentskills.io/specification)
// Generated artifacts: skills/dist/<skill-name>-<version>.zip + manifest.json + SHA256SUMS.txt
// Marketplace-specific artifacts are derived from the canonical source; never hand-maintain duplicates.
//
// Usage:
//   node scripts/skill-package.mjs validate [skill-dir]
//   node scripts/skill-package.mjs build [skill-dir]
//   node scripts/skill-package.mjs package [skill-dir] [out-dir]
import { existsSync, readFileSync, readdirSync, lstatSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_SKILLS_DIR = join(ROOT, 'skills')
const DEFAULT_DIST_DIR = join(DEFAULT_SKILLS_DIR, 'dist')

// Fixed timestamp (1980-01-01) so builds are byte-for-byte reproducible.
const ZIP_EPOCH = { time: 0, date: 0x21 }

const ALLOWED_URL_HOSTS = new Set(['github.com', 'agentskills.io', 'skills.sh'])
const PUBLIC_ROOT_FILES = new Set(['SKILL.md', 'README.md', 'LICENSE'])
function isPublicSkillFile(rel) {
  if (PUBLIC_ROOT_FILES.has(rel)) return true
  const parts = rel.split('/')
  return parts.length >= 2 && ['references', 'assets', 'scripts'].includes(parts[0])
    && parts.every(part => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part))
    && /\.(md|txt|json|mjs|js|py|sh)$/.test(rel)
}
const NETWORK_PATTERNS = [
  /\bfetch\s*\(/,
  /\bXMLHttpRequest\b/,
  /\bWebSocket\s*\(/,
  /\bhttps?:\/\/(?!github\.com\/vsv2014\/MockMate|agentskills\.io|skills\.sh)/,
  /\bcurl\s+/,
  /\bwget\s+/,
  /\b(posthog|mixpanel|gtag)\b/i,
  /\b(sentry|segment|amplitude|plausible)\.(io|com)\b/i,
  /\b(analytics|telemetry)\.(track|send|collect|report|log)\b/i,
]

export function parseFrontmatter(content) {
  // Git may check out text files with CRLF on Windows. Parse the canonical LF
  // representation so validation accepts both checkout formats.
  const normalized = content.replace(/\r\n?/g, '\n')
  if (!normalized.startsWith('---')) throw new Error('SKILL.md must start with YAML frontmatter (---).')
  const end = normalized.indexOf('\n---', 3)
  if (end === -1) throw new Error('SKILL.md frontmatter is not closed.')
  // Normalise CRLF before parsing. Slicing to `end` leaves the final frontmatter
  // line's carriage return attached when the file uses CRLF, and because `.` does
  // not match \r the per-line regex then rejects a perfectly valid line
  // ("Invalid frontmatter line."). That made the whole suite fail on a Windows
  // checkout with core.autocrlf, where every file on disk is CRLF.
  const raw = normalized.slice(3, end)
  const body = normalized.slice(end + 4).replace(/^\n/, '')
  const data = Object.create(null)
  let currentMap = null
  for (const rawLine of raw.split(/\r?\n/)) {
    // The closing-fence search leaves a trailing \r on the final line of
    // CRLF (Windows autocrlf) files; JS `.` and `$` cannot match past it.
    const line = rawLine.replace(/\r$/, '')
    if (!line.trim() || line.trim().startsWith('#')) continue
    const mapMatch = line.match(/^(\s+)([A-Za-z0-9_-]+):\s*(.*)$/)
    if (mapMatch && currentMap) {
      data[currentMap][mapMatch[2]] = unquote(mapMatch[3].trim())
      continue
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (!kv) throw new Error('Invalid frontmatter line.')
    const [, key, value] = kv
    if (value === '') {
      data[key] = Object.create(null)
      currentMap = key
    } else {
      data[key] = unquote(value)
      currentMap = null
    }
  }
  return { data, body }
}

function unquote(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1)
  }
  return value
}

function listFiles(dir, base = dir, symlinks = []) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isSymbolicLink()) symlinks.push(relative(base, full).split(sep).join('/'))
    else if (entry.isDirectory()) out.push(...listFiles(full, base, symlinks))
    else if (entry.isFile()) out.push(relative(base, full).split(sep).join('/'))
  }
  return out.sort()
}

export function validateSkill(skillDir) {
  const errors = []
  const dir = resolve(skillDir)
  const dirName = basename(dir)
  const invalid = errors => ({ errors, name: null, version: null, license: null, files: [] })
  if (!existsSync(dir)) return invalid(['Missing skill directory'])
  if (lstatSync(dir).isSymbolicLink()) return invalid(['Unsupported symlink skill directory.'])
  if (!lstatSync(dir).isDirectory()) return invalid(['Skill directory required.'])
  const symlinks = []
  const files = listFiles(dir, dir, symlinks)
  if (symlinks.length) return invalid(symlinks.map(rel =>
    `Unsupported symlink: ${rel} (skills must contain regular files only).`))
  const skillMdPath = join(dir, 'SKILL.md')
  if (!files.includes('SKILL.md')) return invalid(['Missing SKILL.md'])
  const content = readFileSync(skillMdPath, 'utf8')
  let data, body
  try {
    ;({ data, body } = parseFrontmatter(content))
  } catch (e) {
    return { errors: [e.message], name: null, version: null, license: null, files: [] }
  }

  const name = data.name
  if (typeof name !== 'string' || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name) || name.length > 64 || name.includes('--')) {
    errors.push('name must be 1-64 chars, lowercase letters/numbers/hyphens, no leading/trailing or consecutive hyphens.')
  }
  if (name !== dirName) errors.push('name must match parent directory.')

  const description = data.description
  if (typeof description !== 'string' || description.length === 0 || description.length > 1024) {
    errors.push('description must be 1-1024 characters.')
  }
  if (!data.license || typeof data.license !== 'string') errors.push('license is required (explicit license).')
  else if (data.license !== 'MIT') {
    errors.push('license must be "MIT"; the skill LICENSE file and repository core are MIT.')
  }
  if (data.compatibility !== undefined && (typeof data.compatibility !== 'string' || data.compatibility.length > 500)) {
    errors.push('compatibility must be 1-500 characters when present.')
  }
  if (data.metadata !== undefined) {
    if (typeof data.metadata !== 'object' || Array.isArray(data.metadata)) errors.push('metadata must be a string map.')
    else for (const [k, v] of Object.entries(data.metadata)) {
      if (typeof v !== 'string') errors.push(`metadata.${k} must be a string.`)
    }
  }
  const version = data.metadata?.version
  if (!version || !/^\d+\.\d+\.\d+$/.test(version)) errors.push('metadata.version must be semver (x.y.z).')

  const lineCount = body.split('\n').length
  if (lineCount > 500) errors.push(`SKILL.md body is ${lineCount} lines; keep under 500 (move detail to references/).`)

  // Referenced files must exist (one level deep from skill root per spec).
  const refPattern = /\]\((references\/[^)\s]+|assets\/[^)\s]+|scripts\/[^)\s]+)\)/g
  const references = [...body.matchAll(refPattern)].map(match => match[1])

  for (const rel of references) {
    if (!files.includes(rel) || !isPublicSkillFile(rel))
      errors.push(`Referenced file missing or not a public package file: ${rel}`)
  }
  for (const rel of files) {
    if (!isPublicSkillFile(rel)) {
      errors.push(`Unexpected public skill file: ${rel} (only documented portable resources are packaged).`)
      continue
    }
    if (!/\.(md|txt|json|mjs|js|py|sh)$/.test(rel)) continue
    const text = readFileSync(join(dir, rel), 'utf8')
    for (const pattern of NETWORK_PATTERNS) {
      if (pattern.test(text)) errors.push(`${rel}: network/telemetry pattern ${pattern} is not allowed in skills.`)
    }
    if (/\.\.\//.test(text) && rel === 'SKILL.md') errors.push('SKILL.md must not reference parent directories.')
  }

  if (!files.includes('LICENSE')) errors.push('Missing LICENSE file (explicit license required).')
  else if (!/MIT License/i.test(readFileSync(join(dir, 'LICENSE'), 'utf8').slice(0, 200))) {
    errors.push('LICENSE must be the MIT license text.')
  }

  return { errors, name, version, license: data.license || null, files }
}

function crc32(buf) {
  let table = crc32.table
  if (!table) {
    table = crc32.table = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (const byte of buf) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

// Minimal deterministic STORE (no compression) zip writer. No dependencies.
export function createZip(entries) {
  const chunks = []
  const central = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // UTF-8 flag
    local.writeUInt16LE(0, 8) // STORE
    local.writeUInt16LE(ZIP_EPOCH.time, 10)
    local.writeUInt16LE(ZIP_EPOCH.date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    chunks.push(local, nameBuf, data)
    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(20, 6)
    header.writeUInt16LE(0x0800, 8)
    header.writeUInt16LE(0, 10)
    header.writeUInt16LE(ZIP_EPOCH.time, 12)
    header.writeUInt16LE(ZIP_EPOCH.date, 14)
    header.writeUInt32LE(crc, 16)
    header.writeUInt32LE(data.length, 20)
    header.writeUInt32LE(data.length, 24)
    header.writeUInt16LE(nameBuf.length, 28)
    header.writeUInt32LE(offset, 42)
    central.push(header, nameBuf)
    offset += local.length + nameBuf.length + data.length
  }
  const centralBuf = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, centralBuf, end])
}

export function buildSkill(skillDir) {
  const dir = resolve(skillDir)
  const result = validateSkill(dir)
  if (result.errors.length) throw new Error(`Skill validation failed:\n- ${result.errors.join('\n- ')}`)
  const entries = result.files.map(rel => ({ name: rel, data: readFileSync(join(dir, rel)) }))
  return { name: result.name, version: result.version, license: result.license, files: result.files, entries, zip: createZip(entries) }
}

export function packageSkill(skillDir, outDir = DEFAULT_DIST_DIR) {
  const built = buildSkill(skillDir)
  mkdirSync(outDir, { recursive: true })
  const zipName = `${built.name}-${built.version}.zip`
  const zipPath = join(outDir, zipName)
  // Remove stale artifacts from prior versions of this skill so version
  // bumps never leave outdated zips or checksum lines behind.
  const stalePattern = new RegExp(`^${built.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+\\.\\d+\\.\\d+\\.zip$`)
  for (const f of readdirSync(outDir)) {
    if (f !== zipName && stalePattern.test(f)) rmSync(join(outDir, f))
  }
  writeFileSync(zipPath, built.zip)
  const fileHashes = built.entries.map(e => ({ path: e.name, sha256: sha256(e.data), bytes: e.data.length }))
  const entry = {
    name: built.name,
    version: built.version,
    license: built.license,
    source: `skills/${built.name}`,
    artifact: zipName,
    artifactSha256: sha256(built.zip),
    files: fileHashes,
  }
  // Aggregate manifest: upsert this skill, keep entries from prior runs.
  const manifestPath = join(outDir, 'manifest.json')
  let manifest = { schemaVersion: 1, skills: {} }
  if (existsSync(manifestPath)) {
    try {
      const prev = JSON.parse(readFileSync(manifestPath, 'utf8'))
      if (prev && typeof prev.skills === 'object' && prev.skills) manifest = { schemaVersion: 1, skills: prev.skills }
    } catch { /* corrupt manifest is replaced, not propagated */ }
  }
  manifest.skills[built.name] = entry
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  // Aggregate checksums: upsert this artifact's line, keep the rest.
  const sumsPath = join(outDir, 'SHA256SUMS.txt')
  const lines = new Map()
  if (existsSync(sumsPath)) {
    for (const line of readFileSync(sumsPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([a-f0-9]{64})\s+(\S+)$/)
      if (m) lines.set(m[2], m[1])
    }
  }
  for (const key of [...lines.keys()]) {
    if (key !== zipName && stalePattern.test(key)) lines.delete(key)
  }
  lines.set(zipName, entry.artifactSha256)
  const sorted = [...lines.entries()].sort(([a], [b]) => a.localeCompare(b))
  writeFileSync(sumsPath, sorted.map(([name, hash]) => `${hash}  ${name}`).join('\n') + '\n')
  return { zipPath, manifest: entry }
}

function discoverSkills() {
  if (!existsSync(DEFAULT_SKILLS_DIR)) return []
  return readdirSync(DEFAULT_SKILLS_DIR, { withFileTypes: true })
    .filter(e => e.isDirectory() && e.name !== 'dist')
    .map(e => join(DEFAULT_SKILLS_DIR, e.name))
}

const command = process.argv[2] || 'validate'
const target = process.argv[3] ? resolve(process.argv[3]) : null
const outDir = process.argv[4] ? resolve(process.argv[4]) : DEFAULT_DIST_DIR

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dirs = target ? [target] : discoverSkills()
  if (!dirs.length) {
    console.error('No skills found. Expected skills/<skill-name>/SKILL.md')
    process.exit(1)
  }
  let failed = false
  for (const dir of dirs) {
    const result = validateSkill(dir)
    if (result.errors.length) {
      failed = true
      console.error(`✗ ${basename(dir)}: ${result.errors.join('; ')}`)
    } else {
      console.log(`✓ ${result.name}@${result.version} (${result.files.length} files)`)
    }
    if (command === 'package' && !result.errors.length) {
      const { zipPath } = packageSkill(dir, outDir)
      console.log(`  packaged → ${relative(ROOT, zipPath)}`)
    }
  }
  if (failed) process.exit(1)
}
