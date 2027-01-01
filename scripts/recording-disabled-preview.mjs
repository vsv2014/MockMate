// CI-only profile: an isolated unsigned BYOK preview with new capture/export
// disabled. Full recording-enabled release gates remain unchanged.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { extractFile, listPackage } from '@electron/asar'

const require = createRequire(import.meta.url)
const excluded = /(^|[\\/])(?:ffmpeg-static(?:[\\/]|$)|ffmpeg\.exe$|ffmpeg\.exe\.LICENSE$)/i
const dependencyGroups = ['dependencies', 'optionalDependencies', 'devDependencies', 'peerDependencies']
const packageNames = entries => entries.some(entry => excluded.test(entry))

function assertIsolated(pkg) {
  if (pkg.personalPreviewBuild !== true || pkg.build?.appId !== 'com.mockmate.personal.preview'
    || pkg.managedApiBase !== '' || pkg.build?.publish !== null || pkg.build?.win?.forceCodeSigning !== false
    || pkg.build?.win?.verifyUpdateCodeSignature !== true) {
    throw new Error('Recording-disabled profile only supports the isolated unsigned BYOK preview')
  }
}
export function assertNoRecordingDependency(pkg, lock) {
  for (const group of dependencyGroups) {
    if (pkg[group]?.['ffmpeg-static'] || lock?.packages?.['']?.[group]?.['ffmpeg-static']) {
      throw new Error('Remove ffmpeg-static from the preview manifest and lockfile first')
    }
  }
  if (!lock?.packages || packageNames(Object.keys(lock.packages))) throw new Error('FFmpeg remains in the dependency lock')
}
export function configureRecordingDisabledPreview(pkg, lock) {
  assertIsolated(pkg)
  assertNoRecordingDependency(pkg, lock)
  const result = structuredClone(pkg)
  result.recordingCaptureDisabled = true
  result.build.asarUnpack = (result.build.asarUnpack || []).filter(entry => !excluded.test(entry))
  result.build.files = [...result.build.files, '!**/ffmpeg-static{,/**/*}', '!**/ffmpeg.exe', '!**/ffmpeg.exe.LICENSE']
  return result
}
export function verifyPackagedRecordingDisabledPreview({ packageJson, archiveEntries, unpackedEntries }) {
  // electron-builder removes the build config from packaged package.json.
  if (packageJson.personalPreviewBuild !== true || packageJson.recordingCaptureDisabled !== true
    || packageJson.managedApiBase !== '') throw new Error('Packaged recording-disabled BYOK marker missing')
  if (dependencyGroups.some(group => packageJson[group]?.['ffmpeg-static'])
    || packageNames([...archiveEntries, ...unpackedEntries])) throw new Error('Unexpected external FFmpeg package/binary in release payload')
}
export function verifyRecordingControlsExcluded(rendererAssets) {
  if (!rendererAssets.length) throw new Error('Packaged renderer assets are missing')
  for (const source of rendererAssets) {
    if (/Open local session recorder|Start local recording/.test(source)) throw new Error('New recording controls remain in the packaged renderer')
  }
}
function listTree(dir, parent = '') {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const relative = path.join(parent, entry.name)
    return entry.isDirectory() ? [relative, ...listTree(path.join(dir, entry.name), relative)] : [relative]
  })
}
function run() {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
  const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'))
  if (process.argv[2] === 'configure') {
    const result = configureRecordingDisabledPreview(pkg, lock)
    fs.writeFileSync('package.json', JSON.stringify(result, null, 2) + '\n')
    fs.writeFileSync('.env.production.local', 'VITE_MANAGED_AI_AVAILABLE=false\nVITE_LOCAL_RECORDING_CAPTURE_DISABLED=true\n')
    console.log('Configured isolated recording-disabled BYOK test preview. No public release is authorized by this configuration.')
  } else if (process.argv[2] === 'verify-installed') {
    assertIsolated(pkg)
    assertNoRecordingDependency(pkg, lock)
    if (pkg.recordingCaptureDisabled !== true) throw new Error('Recording-disabled build marker missing')
    try { require.resolve('ffmpeg-static'); throw new Error('ffmpeg-static is still installed') }
    catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error }
    console.log('Recording-disabled preview dependency and build configuration verified.')
  } else if (process.argv[2] === 'verify-packaged') {
    assertIsolated(pkg)
    assertNoRecordingDependency(pkg, lock)
    const app = path.resolve(process.argv[3] || 'release/win-unpacked')
    const archive = path.join(app, 'resources', 'app.asar')
    const archiveEntries = listPackage(archive)
    verifyPackagedRecordingDisabledPreview({
      packageJson: JSON.parse(extractFile(archive, 'package.json').toString('utf8')),
      archiveEntries,
      unpackedEntries: listTree(app),
    })
    const assets = archiveEntries.filter(entry => /^[/\\]dist[/\\]assets[/\\].+\.js$/.test(entry))
    verifyRecordingControlsExcluded(assets.map(entry => extractFile(archive, entry.replace(/^[/\\]/, '').replace(/\\/g, '/')).toString('utf8')))
    console.log('Packaged app has the recording-disabled marker and no external ffmpeg-static binary (Chromium ffmpeg.dll is unrelated).')
  } else throw new Error('Use configure, verify-installed or verify-packaged')
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run()
