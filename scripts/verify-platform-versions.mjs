import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))

const expected = {
  electron: '45.8.1',
  'electron-builder': '26.18.1',
  'electron-updater': '6.8.11',
}
const safeTarVersion = '8.2.5'

// Keep the packaging-only ESM update explicit. The stable electron-builder
// release still declares the older ASAR/universal chain, so these overrides are
// intentional compatibility pins rather than an accidental transitive upgrade.
const expectedPackagingOverrides = {
  '@electron/asar': '4.3.4',
  '@electron/universal': '3.0.6',
  glob: '15.0.14',
  minimatch: '11.0.33',
}
const expectedResolvedPackaging = {
  'node_modules/@electron/asar': '4.3.4',
  'node_modules/@electron/universal': '3.0.6',
  'node_modules/glob': '15.0.14',
  'node_modules/minimatch': '11.0.33',
  'node_modules/filelist/node_modules/minimatch': '5.1.9',
  'node_modules/rimraf': '4.3.1',
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

assert(pkg.devDependencies.electron === expected.electron, `electron must be ${expected.electron}`)
assert(pkg.devDependencies['electron-builder'] === expected['electron-builder'], `electron-builder must be ${expected['electron-builder']}`)
assert(pkg.dependencies['electron-updater'] === expected['electron-updater'], `electron-updater must be ${expected['electron-updater']}`)

for (const [name, version] of Object.entries(expected)) {
  assert(!/(?:alpha|beta|rc|nightly)/i.test(version), `${name} must not use a prerelease version`)
}

assert(lock.version === pkg.version, 'package-lock root version must match package.json')
assert(lock.packages?.['']?.version === pkg.version, 'package-lock root package version must match package.json')
assert(lock.packages?.['']?.devDependencies?.electron === expected.electron, 'lockfile electron spec must match')
assert(lock.packages?.['']?.devDependencies?.['electron-builder'] === expected['electron-builder'], 'lockfile electron-builder spec must match')
assert(lock.packages?.['']?.dependencies?.['electron-updater'] === expected['electron-updater'], 'lockfile electron-updater spec must match')
assert(lock.packages?.['node_modules/electron']?.version === expected.electron, 'resolved electron version must match')
assert(lock.packages?.['node_modules/electron-builder']?.version === expected['electron-builder'], 'resolved electron-builder version must match')
assert(lock.packages?.['node_modules/electron-updater']?.version === expected['electron-updater'], 'resolved electron-updater version must match')
assert(pkg.overrides?.tar === safeTarVersion, `tar override must be ${safeTarVersion}`)
assert(lock.packages?.['node_modules/tar']?.version === safeTarVersion, `resolved tar must be ${safeTarVersion}`)
for (const [name, version] of Object.entries(expectedPackagingOverrides)) {
  assert(pkg.overrides?.[name] === version, `${name} override must be ${version}`)
}
assert(pkg.overrides?.minimatch === '11.0.33', 'minimatch override must be 11.0.33')
assert(pkg.overrides?.['app-builder-lib']?.minimatch === '11.0.33', 'app-builder-lib minimatch override must be 11.0.33')
assert(pkg.overrides?.filelist?.minimatch === '5.1.9', 'filelist must retain its compatible minimatch 5.1.9')
assert(pkg.overrides?.temp?.rimraf === '4.3.1', 'temp rimraf override must be 4.3.1')
for (const [packagePath, version] of Object.entries(expectedResolvedPackaging)) {
  assert(lock.packages?.[packagePath]?.version === version, `resolved ${packagePath} must be ${version}`)
}

console.log(`Platform dependency contract verified: Electron ${expected.electron}, builder ${expected['electron-builder']}, updater ${expected['electron-updater']}, tar ${safeTarVersion}, ASAR ${expectedPackagingOverrides['@electron/asar']}, universal ${expectedPackagingOverrides['@electron/universal']}`)
