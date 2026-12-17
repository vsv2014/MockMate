import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { PassThrough, Readable } from 'node:stream'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { exportRecordingToMp4, buildMp4Args, parseFfmpegProgress, probeFfmpegEncoders, EXPORT_RESERVE_BYTES } = require('./recording-export.cjs')
let directory
let sourcePath
let outputPath

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'mockmate-mp4-'))
  sourcePath = path.join(directory, 'capture.webm')
  outputPath = path.join(directory, 'export.mp4')
  writeFileSync(sourcePath, Buffer.from('synthetic-webm'))
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

function fakeSpawn({ exitCode = 0, bytes = Buffer.concat([Buffer.from('0000ftypisom'), Buffer.alloc(32, 7)]) } = {}) {
  return vi.fn((_binary, args) => {
    const child = new EventEmitter()
    child.stdout = new PassThrough()
    child.stderr = new PassThrough()
    child.kill = vi.fn()
    queueMicrotask(() => {
      writeFileSync(args.at(-1), bytes)
      child.stdout.write('out_time_ms=5000000\n')
      child.stderr.write('suppressed diagnostic')
      child.emit('close', exitCode, null)
    })
    return child
  })
}

describe('local MP4 export', () => {
  it('transcodes to a temporary H.264/AAC MP4, validates ftyp, then atomically publishes it', async () => {
    const spawnProcess = fakeSpawn()
    const onProgress = vi.fn()
    const result = await exportRecordingToMp4({
      sourcePath, destination: outputPath, ffmpegPath: '/trusted/ffmpeg', durationMs: 10_000,
      getFreeBytes: async () => 2 * 1024 ** 3, spawnProcess, onProgress,
    })
    expect(result).toEqual({ exported: true, fileName: 'export.mp4', byteLength: 44 })
    expect(readFileSync(outputPath).toString('ascii', 4, 8)).toBe('ftyp')
    expect(spawnProcess).toHaveBeenCalledTimes(1)
    const [binary, args, options] = spawnProcess.mock.calls[0]
    expect(binary).toBe('/trusted/ffmpeg')
    expect(args).toContain(sourcePath)
    expect(args).toContain('libx264')
    expect(args).toContain('aac')
    expect(args.at(-1)).toMatch(/\.partial\.mp4$/)
    expect(options).toMatchObject({ windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    expect(onProgress.mock.calls).toEqual([[0.5], [1]])
    expect(readdirSync(directory).some(name => name.endsWith('.partial.mp4'))).toBe(false)
  })

  it('streams decrypted app-managed media into FFmpeg without creating a plaintext source file', async () => {
    const sourceBytes = Buffer.from('decrypted-webm-stream')
    const received = []
    const spawnProcess = vi.fn((_binary, args, options) => {
      const child = new EventEmitter()
      child.stdout = new PassThrough()
      child.stderr = new PassThrough()
      child.stdin = new PassThrough()
      child.stdin.on('data', chunk => received.push(Buffer.from(chunk)))
      child.kill = vi.fn()
      child.stdin.once('finish', () => {
        writeFileSync(args.at(-1), Buffer.concat([Buffer.from('0000ftypisom'), Buffer.alloc(32, 7)]))
        child.stdout.write('out_time_ms=1000000\n')
        child.emit('close', 0, null)
      })
      return child
    })
    const result = await exportRecordingToMp4({
      sourceStream: Readable.from([sourceBytes]), sourceByteLength: sourceBytes.length,
      destination: outputPath, ffmpegPath: '/trusted/ffmpeg', durationMs: 1000,
      getFreeBytes: async () => 2 * 1024 ** 3, spawnProcess,
    })
    expect(result.exported).toBe(true)
    expect(received).toEqual([sourceBytes])
    expect(spawnProcess.mock.calls[0][1]).toContain('pipe:0')
    expect(spawnProcess.mock.calls[0][2].stdio).toEqual(['pipe', 'pipe', 'pipe'])
    expect(readdirSync(directory)).not.toContain('decrypted-webm-stream')
  })

  it('aborts a running FFmpeg export, closes its source stream, and removes the partial destination', async () => {
    const started = Promise.withResolvers()
    const sourceStream = new PassThrough()
    const spawnProcess = vi.fn((_binary, args) => {
      const child = new EventEmitter()
      child.stdout = new PassThrough()
      child.stderr = new PassThrough()
      child.stdin = new PassThrough()
      child.kill = vi.fn(() => {
        queueMicrotask(() => child.emit('close', null, 'SIGTERM'))
        return true
      })
      started.resolve({ child, temporary: args.at(-1) })
      return child
    })
    const abort = new AbortController()
    const operation = exportRecordingToMp4({
      sourceStream, sourceByteLength: 32, destination: outputPath, ffmpegPath: '/trusted/ffmpeg',
      getFreeBytes: async () => 2 * 1024 ** 3, spawnProcess, signal: abort.signal,
    })
    const { child, temporary } = await started.promise
    abort.abort()
    await expect(operation).rejects.toMatchObject({ code: 'recording_operation_cancelled' })
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')
    expect(sourceStream.destroyed).toBe(true)
    expect(readdirSync(directory)).not.toContain(path.basename(temporary))
    expect(readdirSync(directory)).not.toContain('export.mp4')
  })

  it('does not publish a validated temporary file if authorization is revoked before atomic rename', async () => {
    const spawnProcess = fakeSpawn()
    let checks = 0
    await expect(exportRecordingToMp4({
      sourcePath, destination: outputPath, ffmpegPath: '/trusted/ffmpeg',
      getFreeBytes: async () => 2 * 1024 ** 3,
      spawnProcess,
      assertAuthorized: async () => {
        checks += 1
        if (checks === 4) throw Object.assign(new Error('scope_not_authorized'), { code: 'scope_not_authorized' })
      },
    })).rejects.toMatchObject({ code: 'scope_not_authorized' })
    expect(readdirSync(directory).some(name => name.endsWith('.partial.mp4'))).toBe(false)
    expect(readdirSync(directory)).not.toContain('export.mp4')
  })

  it('does not spawn FFmpeg when the destination disk lacks the conservative export reserve', async () => {
    const spawnProcess = fakeSpawn()
    await expect(exportRecordingToMp4({
      sourcePath, destination: outputPath, ffmpegPath: '/trusted/ffmpeg',
      getFreeBytes: async () => EXPORT_RESERVE_BYTES - 1, spawnProcess,
    })).rejects.toMatchObject({ code: 'insufficient_disk_space' })
    expect(spawnProcess).not.toHaveBeenCalled()
    expect(readdirSync(directory).map(name => name.endsWith('.partial.mp4'))).toEqual([false])
  })

  it('removes partial output and returns a sanitized error when FFmpeg fails', async () => {
    const spawnProcess = fakeSpawn({ exitCode: 1 })
    await expect(exportRecordingToMp4({
      sourcePath, destination: outputPath, ffmpegPath: '/trusted/ffmpeg',
      getFreeBytes: async () => 2 * 1024 ** 3, spawnProcess,
    })).rejects.toMatchObject({ code: 'mp4_export_failed' })
    expect(readdirSync(directory).some(name => name.endsWith('.partial.mp4'))).toBe(false)
    expect(readdirSync(directory)).not.toContain('export.mp4')
  })

  it('rejects invalid output containers instead of returning a broken export', async () => {
    const spawnProcess = fakeSpawn({ bytes: Buffer.alloc(64, 7) })
    await expect(exportRecordingToMp4({
      sourcePath, destination: outputPath, ffmpegPath: '/trusted/ffmpeg',
      getFreeBytes: async () => 2 * 1024 ** 3, spawnProcess,
    })).rejects.toMatchObject({ code: 'mp4_export_invalid' })
    expect(readdirSync(directory)).not.toContain('export.mp4')
    expect(readdirSync(directory).some(name => name.endsWith('.partial.mp4'))).toBe(false)
  })

  it('never accepts relative paths or an arbitrary extension', async () => {
    const spawnProcess = fakeSpawn()
    await expect(exportRecordingToMp4({
      sourcePath: 'capture.webm', destination: outputPath, ffmpegPath: '/trusted/ffmpeg', spawnProcess,
    })).rejects.toMatchObject({ code: 'recording_media_unavailable' })
    await expect(exportRecordingToMp4({
      sourcePath, destination: path.join(directory, 'export.mov'), ffmpegPath: '/trusted/ffmpeg', spawnProcess,
    })).rejects.toMatchObject({ code: 'recording_export_path_invalid' })
    expect(spawnProcess).not.toHaveBeenCalled()
  })

  it('requires both libx264 and native AAC before reporting MP4 export capability', () => {
    const spawnSyncProcess = vi.fn(() => ({
      status: 0,
      stdout: ' V....D libx264 H.264 encoder\n A..... aac AAC encoder\n',
      stderr: '',
    }))
    expect(probeFfmpegEncoders('/trusted/ffmpeg.exe', spawnSyncProcess)).toBe(true)
    expect(spawnSyncProcess).toHaveBeenCalledWith('/trusted/ffmpeg.exe', ['-hide_banner', '-encoders'], expect.objectContaining({
      encoding: 'utf8', windowsHide: true, timeout: 15_000,
    }))
    expect(probeFfmpegEncoders('/trusted/ffmpeg.exe', () => ({ status: 0, stdout: ' A..... aac AAC encoder', stderr: '' }))).toBe(false)
    expect(probeFfmpegEncoders('relative-ffmpeg.exe', spawnSyncProcess)).toBe(false)
  })

  it('builds no-shell arguments and parses bounded progress', () => {
    const args = buildMp4Args({ sourcePath: '/private/source.webm', temporaryPath: '/out/movie.partial.mp4' })
    expect(args).toContain('/private/source.webm')
    expect(args).toContain('/out/movie.partial.mp4')
    expect(args).toContain('-nostdin')
    expect(args).not.toContain('-filter_complex')
    expect(parseFfmpegProgress('out_time_ms=5000000', 10_000)).toBe(0.5)
    expect(parseFfmpegProgress('out_time_ms=20000000', 10_000)).toBe(0.99)
    expect(parseFfmpegProgress('progress=end', 10_000)).toBeNull()
  })
})
