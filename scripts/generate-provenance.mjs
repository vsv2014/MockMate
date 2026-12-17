import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const hash = value => createHash('sha256').update(value).digest('hex')
const read = name => readFileSync(join(root, name))
const runGit = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const projects = [
  { id: 'desktop', directory: root, manifest: 'package.json', lock: 'package-lock.json' },
  { id: 'backend', directory: join(root, 'backend'), manifest: 'backend/package.json', lock: 'backend/package-lock.json' },
  { id: 'mobile', directory: join(root, 'mobile'), manifest: 'mobile/package.json', lock: 'mobile/package-lock.json' },
]
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const sboms = []

for (const project of projects) {
  const pkg = JSON.parse(read(project.manifest).toString('utf8'))
  const result = spawnSync(npm, ['sbom', '--package-lock-only', '--sbom-format=cyclonedx'], {
    cwd: project.directory,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    shell: process.platform === 'win32',
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`npm sbom failed for ${project.id} (${result.status}): ${(result.stderr || result.stdout || '').trim()}`)
  }
  const text = `${result.stdout.trim()}\n`
  const sbom = JSON.parse(text)
  if (sbom.bomFormat !== 'CycloneDX' || !Array.isArray(sbom.components)) {
    throw new Error(`npm did not produce a CycloneDX SBOM with components for ${project.id}.`)
  }
  const rootComponent = sbom.metadata?.component
  if (rootComponent?.version !== pkg.version || !rootComponent?.purl?.startsWith('pkg:npm/')) {
    throw new Error(`SBOM root component does not match ${project.id}/package.json.`)
  }
  const rootLicenseIds = (rootComponent.licenses || []).map(item => item.license?.id || item.expression).filter(Boolean)
  if (pkg.license && !rootLicenseIds.includes(pkg.license)) {
    throw new Error(`SBOM root component does not declare ${project.id}'s ${pkg.license} license.`)
  }
  const filename = `mockmate-${project.id}.sbom.cdx.json`
  sboms.push({
    project: project.id,
    filename,
    text,
    componentCount: sbom.components.length,
    format: sbom.bomFormat,
    specVersion: sbom.specVersion,
    componentsWithoutLicenseMetadata: sbom.components
      .filter(component => !Array.isArray(component.licenses) || component.licenses.length === 0)
      .map(component => `${component.name}@${component.version || 'unknown'}`)
      .sort(),
  })
}

const testedRevision = runGit(['rev-parse', 'HEAD'])
if (process.env.GITHUB_EVENT_NAME === 'pull_request' && !process.env.GITHUB_HEAD_SHA) {
  throw new Error('GITHUB_HEAD_SHA is required for pull-request provenance.')
}
const candidateRevision = process.env.GITHUB_HEAD_SHA || testedRevision
if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(candidateRevision) || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(testedRevision)) {
  throw new Error('Candidate and tested revisions must be full Git commit IDs.')
}
const repository = process.env.GITHUB_REPOSITORY
  ? `https://github.com/${process.env.GITHUB_REPOSITORY}.git`
  : runGit(['config', '--get', 'remote.origin.url'])
const artifactDirectory = join(root, 'artifacts')
mkdirSync(artifactDirectory, { recursive: true })
const summaries = []
for (const sbom of sboms) {
  const path = join(artifactDirectory, sbom.filename)
  writeFileSync(path, sbom.text)
  summaries.push({
    project: sbom.project,
    file: sbom.filename,
    sha256: hash(readFileSync(path)),
    format: sbom.format,
    specVersion: sbom.specVersion,
    componentCount: sbom.componentCount,
    componentsWithoutLicenseMetadata: sbom.componentsWithoutLicenseMetadata,
  })
}
const materials = projects.flatMap(project => [project.manifest, project.lock]).map(name => ({ name, sha256: hash(read(name)) }))
const provenance = {
  format: 'mockmate-source-input-record/v1',
  assertion: 'Unsigned traceability record; not a cryptographic attestation, reproducible-build claim, or legal opinion.',
  generatedAt: new Date().toISOString(),
  source: { repository, candidateRevision, testedRevision },
  materials,
  sboms: summaries,
}
const provenancePath = join(artifactDirectory, 'mockmate.provenance.json')
writeFileSync(provenancePath, `${JSON.stringify(provenance, null, 2)}\n`)
for (const sbom of sboms) {
  console.log(`Wrote ${join(artifactDirectory, sbom.filename)} (${sbom.componentCount} dependency components).`)
}
console.log(`Wrote ${provenancePath} for candidate ${candidateRevision} (tested revision ${testedRevision}).`)
for (const sbom of sboms) {
  if (sbom.componentsWithoutLicenseMetadata.length) {
    console.warn(`${sbom.project} SBOM has ${sbom.componentsWithoutLicenseMetadata.length} components without license metadata; see docs/DEPENDENCY_PROVENANCE.md.`)
  }
}
