import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function validateFfmpegReleaseApproval({ packageJson, lockfile, env = process.env } = {}) {
  const declared = packageJson?.dependencies?.['ffmpeg-static']
  if (!declared) return { required: false }

  const locked = lockfile?.packages?.['node_modules/ffmpeg-static']
  if (!locked || typeof locked.version !== 'string') {
    throw new Error('ffmpeg-static is declared but missing from package-lock.json; public packaging is blocked.')
  }
  if (locked.license !== 'GPL-3.0-or-later') {
    throw new Error(`Unexpected ffmpeg-static license metadata (${String(locked.license)}); review the release gate before publishing.`)
  }

  const licenseApproved = env.MOCKMATE_FFMPEG_DISTRIBUTION_APPROVED === 'true'
  const licenseReference = typeof env.MOCKMATE_FFMPEG_LICENSE_REVIEW_REFERENCE === 'string'
    ? env.MOCKMATE_FFMPEG_LICENSE_REVIEW_REFERENCE.trim()
    : ''
  const windowsAccepted = env.MOCKMATE_LOCAL_RECORDING_WINDOWS_ACCEPTED === 'true'
  const windowsReference = typeof env.MOCKMATE_LOCAL_RECORDING_VALIDATION_REFERENCE === 'string'
    ? env.MOCKMATE_LOCAL_RECORDING_VALIDATION_REFERENCE.trim()
    : ''
  if (!licenseApproved || !licenseReference || !windowsAccepted || !windowsReference) {
    throw new Error('Public distribution is blocked: complete and archive both the exact-binary FFmpeg licensing review and the clean Windows local-recording acceptance, then set MOCKMATE_FFMPEG_DISTRIBUTION_APPROVED=true, MOCKMATE_FFMPEG_LICENSE_REVIEW_REFERENCE, MOCKMATE_LOCAL_RECORDING_WINDOWS_ACCEPTED=true and MOCKMATE_LOCAL_RECORDING_VALIDATION_REFERENCE.')
  }

  return {
    required: true,
    version: locked.version,
    license: locked.license,
    licenseReference,
    windowsReference,
  }
}

function run() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const lockfile = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
  const approval = validateFfmpegReleaseApproval({ packageJson, lockfile })
  if (!approval.required) {
    console.log('No ffmpeg-static binary is included; FFmpeg distribution approval is not required.')
    return
  }
  console.log(`FFmpeg license and Windows recording acceptance references present for ffmpeg-static@${approval.version} (${approval.license}).`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    run()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
