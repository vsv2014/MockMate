import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const RESERVED_SEGMENTS = new Set(['commercial-skill', 'commercial-skills', 'private-commercial'])
const EXCLUDED_DIRECTORIES = new Set(['.git', 'node_modules', '.cache', '.next', '.vite'])
const violations = []

function normalizedSegment(segment) {
  const lower = segment.toLowerCase()
  const extension = lower.lastIndexOf('.')
  return extension > 0 ? lower.slice(0, extension) : lower
}

function scan(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    const relativePath = relative(root, path).replaceAll('\\', '/')
    if (RESERVED_SEGMENTS.has(normalizedSegment(entry.name))) {
      violations.push(relativePath)
      continue
    }
    if (entry.isDirectory() && !EXCLUDED_DIRECTORIES.has(entry.name)) scan(path)
  }
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (pkg.license !== 'MIT') violations.push('package.json must keep the public-core license as MIT')
const licenseText = readFileSync(join(root, 'LICENSE'), 'utf8')
if (licenseText.split(/\r?\n/, 1)[0] !== 'MIT License') violations.push('LICENSE must contain the root MIT license')
const buildSurface = JSON.stringify({
  files: pkg.build?.files,
  extraFiles: pkg.build?.extraFiles,
  extraResources: pkg.build?.extraResources,
  npmFiles: pkg.files,
})
for (const segment of RESERVED_SEGMENTS) {
  if (buildSurface.toLowerCase().includes(segment)) violations.push(`package/build config references reserved path "${segment}"`)
}

scan(root)
if (violations.length) {
  console.error('Public-boundary verification failed:')
  for (const violation of [...new Set(violations)].sort()) console.error(`- ${violation}`)
  process.exitCode = 1
} else {
  console.log('Public-boundary verification passed: no reserved commercial-skill paths in the workspace or package/build config.')
}
