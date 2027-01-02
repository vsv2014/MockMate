'use strict'

// Electron can report encryption as available while selecting its insecure
// basic_text backend. Both conditions must be checked before any credential
// leaves the renderer or is persisted.
function credentialEncryptionAvailable(safeStorage) {
  try {
    return Boolean(safeStorage
      && typeof safeStorage.isEncryptionAvailable === 'function'
      && safeStorage.isEncryptionAvailable()
      && typeof safeStorage.getSelectedStorageBackend === 'function'
      && safeStorage.getSelectedStorageBackend() !== 'basic_text')
  } catch { return false }
}

function requireCredentialEncryption(safeStorage) {
  if (credentialEncryptionAvailable(safeStorage)) return
  const error = new Error('OS credential encryption is unavailable. Configure a system keychain; MockMate will not store credentials in plaintext.')
  error.code = 'CREDENTIAL_ENCRYPTION_UNAVAILABLE'
  throw error
}

module.exports = { credentialEncryptionAvailable, requireCredentialEncryption }
