import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import vm from 'node:vm'
import credentialStorage from './credential-storage.cjs'

const { credentialEncryptionAvailable, requireCredentialEncryption } = credentialStorage
const main = fs.readFileSync(new URL('./main.cjs', import.meta.url), 'utf8')
const envFunctions = main.slice(
  main.indexOf('function userEnvPaths()'),
  main.indexOf('function loadEnv()'),
)

describe('desktop credential encryption policy', () => {
  let directory
  let safeStorage
  let scope
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-credentials-'))
    safeStorage = {
      available: true,
      backend: 'generic',
      isEncryptionAvailable() { return this.available },
      getSelectedStorageBackend() { return this.backend },
      encryptString: value => Buffer.from(`encrypted:${value}`),
      decryptString: value => {
        const text = value.toString()
        if (!text.startsWith('encrypted:')) throw new Error('bad ciphertext')
        return text.slice('encrypted:'.length)
      },
    }
    scope = {
      app: { getPath: () => directory }, fs, path, crypto, process,
      safeStorage, credentialEncryptionAvailable, requireCredentialEncryption,
      console: { log() {}, warn() {} },
    }
    vm.runInNewContext(envFunctions, scope)
  })
  afterEach(() => { fs.rmSync(directory, { recursive: true, force: true }) })

  it('rejects unavailable and basic_text storage without writing plaintext', () => {
    for (const storage of [
      { isEncryptionAvailable: () => false },
      { isEncryptionAvailable: () => true },
      { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'basic_text' },
    ]) {
      expect(() => requireCredentialEncryption(storage)).toThrow(/will not store credentials in plaintext/)
      expect(credentialEncryptionAvailable(storage)).toBe(false)
    }
    fs.writeFileSync(path.join(directory, '.env'), 'OPENAI_API_KEY=synthetic\n')
    safeStorage.available = false
    expect(scope.readUserEnvText()).toBe('')
    expect(() => scope.writeUserEnvText('OPENAI_API_KEY=replacement\n')).toThrow(/plaintext/)
    expect(fs.readFileSync(path.join(directory, '.env'), 'utf8')).toBe('OPENAI_API_KEY=synthetic\n')
    expect(fs.existsSync(path.join(directory, '.env.enc'))).toBe(false)
  })

  it('migrates legacy plaintext only after an encrypted write succeeds', () => {
    const plain = path.join(directory, '.env')
    fs.writeFileSync(plain, 'OPENAI_API_KEY=synthetic\n')
    expect(scope.readUserEnvText()).toBe('OPENAI_API_KEY=synthetic\n')
    expect(fs.existsSync(plain)).toBe(false)
    const encrypted = fs.readFileSync(path.join(directory, '.env.enc'))
    expect(safeStorage.decryptString(encrypted)).toBe('OPENAI_API_KEY=synthetic\n')
  })

  it('does not fall back to plaintext when encrypted credentials cannot be decrypted', () => {
    fs.writeFileSync(path.join(directory, '.env.enc'), 'not-a-ciphertext')
    fs.writeFileSync(path.join(directory, '.env'), 'OPENAI_API_KEY=legacy\n')
    expect(() => scope.readUserEnvText()).toThrow(/existing credentials were not overwritten/)
    expect(fs.readFileSync(path.join(directory, '.env'), 'utf8')).toBe('OPENAI_API_KEY=legacy\n')
  })

  it('writes credentials only through encrypted storage and removes the legacy copy', () => {
    fs.writeFileSync(path.join(directory, '.env'), 'OLD=value\n')
    expect(scope.writeUserEnvText('NEW=value\n')).toEqual({ encrypted: true })
    expect(fs.existsSync(path.join(directory, '.env'))).toBe(false)
    expect(safeStorage.decryptString(fs.readFileSync(path.join(directory, '.env.enc')))).toBe('NEW=value\n')
  })

  it('keeps the previous encrypted credentials as the last-known-good backup', () => {
    scope.writeUserEnvText('OLD=value\n')
    scope.writeUserEnvText('NEW=value\n')
    const backup = fs.readFileSync(path.join(directory, '.env.enc.bak'))
    expect(safeStorage.decryptString(backup)).toBe('OLD=value\n')
    expect(safeStorage.decryptString(fs.readFileSync(path.join(directory, '.env.enc')))).toBe('NEW=value\n')
  })
})
