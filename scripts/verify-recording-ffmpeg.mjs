import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { probeFfmpegEncoders } from '../electron/recording-export.cjs'

const require = createRequire(import.meta.url)

function runFfmpeg(ffmpegPath, args, spawnSyncProcess = spawnSync) {
  let result
  try {
    result = spawnSyncProcess(ffmpegPath, args, {
      encoding: 'utf8', timeout: 30_000, maxBuffer: 16 * 1024 * 1024,
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    throw new Error(`Could not execute packaged FFmpeg (${error?.code || 'spawn failed'}).`)
  }
  if (result?.error || result?.status !== 0) {
    throw new Error(`Packaged FFmpeg command failed (${args.join(' ')}): ${(result?.error?.message || result?.status) ?? 'unknown exit'}`)
  }
  return result
}

export function inspectRecordingFfmpeg(ffmpegPath, { spawnSyncProcess = spawnSync } = {}) {
  if (typeof ffmpegPath !== 'string' || !path.isAbsolute(ffmpegPath)) {
    throw new Error('FFmpeg binary path must be absolute.')
  }
  let stat
  try { stat = fs.statSync(ffmpegPath) } catch { throw new Error(`Packaged FFmpeg binary is missing: ${ffmpegPath}`) }
  if (!stat.isFile() || stat.size <= 0) throw new Error(`Packaged FFmpeg binary is empty or not a file: ${ffmpegPath}`)

  const packageEntry = require.resolve('ffmpeg-static')
  const ffmpegPackage = JSON.parse(fs.readFileSync(path.join(path.dirname(packageEntry), 'package.json'), 'utf8'))
  if (ffmpegPackage.license !== 'GPL-3.0-or-later') {
    throw new Error(`Unexpected ffmpeg-static license metadata: ${String(ffmpegPackage.license)}`)
  }

  const versionResult = runFfmpeg(ffmpegPath, ['-version'], spawnSyncProcess)
  const versionOutput = `${versionResult.stdout || ''}\n${versionResult.stderr || ''}`.trim()
  const versionLine = versionOutput.split(/\r?\n/)[0]
  if (!/^ffmpeg version\s+/i.test(versionLine)) throw new Error('FFmpeg did not return a recognizable version string.')

  const encodersResult = runFfmpeg(ffmpegPath, ['-hide_banner', '-encoders'], spawnSyncProcess)
  if (!probeFfmpegEncoders(ffmpegPath, () => encodersResult)) {
    throw new Error('Packaged FFmpeg must expose both the libx264 video encoder and AAC audio encoder.')
  }

  const buildConfigResult = runFfmpeg(ffmpegPath, ['-hide_banner', '-buildconf'], spawnSyncProcess)
  const buildConfiguration = `${buildConfigResult.stdout || ''}\n${buildConfigResult.stderr || ''}`.trim()
  if (!buildConfiguration) throw new Error('FFmpeg build configuration was empty; licensing review cannot proceed.')

  const licensePath = [`${ffmpegPath}.LICENSE`, path.join(path.dirname(ffmpegPath), 'LICENSE')]
    .find(candidate => {
      try { return fs.statSync(candidate).isFile() && fs.statSync(candidate).size > 1000 } catch { return false }
    })
  if (!licensePath) throw new Error('Packaged FFmpeg license sidecar is missing; refusing to validate this package.')

  const binaryHash = crypto.createHash('sha256').update(fs.readFileSync(ffmpegPath)).digest('hex')
  const licenseHash = crypto.createHash('sha256').update(fs.readFileSync(licensePath)).digest('hex')
  return {
    version: versionLine,
    packageVersion: ffmpegPackage.version,
    packageLicense: ffmpegPackage.license,
    binarySha256: binaryHash,
    licenseSidecar: path.relative(process.cwd(), licensePath),
    licenseSidecarSha256: licenseHash,
    encoders: { video: 'libx264', audio: 'aac' },
    buildConfiguration,
  }
}

function resolveInstalledBinary() {
  const packageEntry = require.resolve('ffmpeg-static')
  const fileName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  return path.join(path.dirname(packageEntry), fileName)
}

function main() {
  const arg = process.argv[2]
  const target = arg ? path.resolve(arg) : resolveInstalledBinary()
  const report = inspectRecordingFfmpeg(target)
  console.log(JSON.stringify(report, null, 2))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
