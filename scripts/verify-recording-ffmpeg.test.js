import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { inspectRecordingFfmpeg } from './verify-recording-ffmpeg.mjs'

const tempDirectories = []
function createFixture({ license = true } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-ffmpeg-verify-'))
  tempDirectories.push(directory)
  const binary = path.join(directory, 'ffmpeg.exe')
  fs.writeFileSync(binary, 'test binary fixture')
  if (license) fs.writeFileSync(`${binary}.LICENSE`, Buffer.alloc(2048, 0x41))
  return binary
}

function spawnResult(args) {
  if (args[0] === '-version') return { status: 0, stdout: 'ffmpeg version 6.1.1 test build\n', stderr: '' }
  if (args.includes('-encoders')) return {
    status: 0,
    stdout: ' V..... libx264\n A..... aac\n',
    stderr: '',
  }
  if (args.includes('-buildconf')) return { status: 0, stdout: 'configuration: --enable-gpl --enable-libx264\n', stderr: '' }
  return { status: 1, stdout: '', stderr: 'unexpected command' }
}

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

describe('packaged FFmpeg release verifier', () => {
  it('requires the expected version, H.264/AAC encoders, and license sidecar', () => {
    const binary = createFixture()
    const report = inspectRecordingFfmpeg(binary, { spawnSyncProcess: (_path, args) => spawnResult(args) })
    expect(report).toMatchObject({
      version: 'ffmpeg version 6.1.1 test build',
      packageLicense: 'GPL-3.0-or-later',
      encoders: { video: 'libx264', audio: 'aac' },
    })
    expect(report.binarySha256).toMatch(/^[a-f0-9]{64}$/)
    expect(report.licenseSidecarSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(report.buildConfiguration).toContain('--enable-libx264')
  })

  it('fails if the package cannot provide both required encoders', () => {
    const binary = createFixture()
    expect(() => inspectRecordingFfmpeg(binary, {
      spawnSyncProcess: (_path, args) => args.includes('-encoders')
        ? { status: 0, stdout: ' V..... libx264\n', stderr: '' }
        : spawnResult(args),
    })).toThrow(/must expose both the libx264 video encoder and AAC audio encoder/)
  })

  it('fails if the unpacked license sidecar is missing', () => {
    const binary = createFixture({ license: false })
    expect(() => inspectRecordingFfmpeg(binary, { spawnSyncProcess: (_path, args) => spawnResult(args) }))
      .toThrow(/license sidecar is missing/)
  })
})
