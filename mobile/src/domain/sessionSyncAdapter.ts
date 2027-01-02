import { Directory, File, Paths } from 'expo-file-system'
import { SessionSyncStore, type SessionSyncStorage } from './sessionSync'

/** Keep cache metadata in the app's private documents directory, scoped by owner. */
const sessionSyncStorage: SessionSyncStorage = {
  async ensureDirectory(path) {
    const directory = new Directory(path)
    if (!directory.exists) directory.create({ idempotent: true, intermediates: true })
  },
  async readText(path) {
    const file = new File(path)
    return file.exists ? await file.text() : null
  },
  async writeText(path, text) {
    // Write a sidecar first, then move it over the previous snapshot. A crash
    // during the write therefore leaves either the old or new complete JSON,
    // never a partially parsed cache/outbox file.
    const destination = new File(path)
    const temporary = new File(`${path}.tmp`)
    if (temporary.exists) temporary.delete()
    temporary.create({ intermediates: true, overwrite: true })
    temporary.write(text)
    await temporary.move(destination, { overwrite: true })
  },
  async remove(path) {
    const file = new File(path)
    if (file.exists) file.delete()
    const temporary = new File(`${path}.tmp`)
    if (temporary.exists) temporary.delete()
  },
}

export const sessionSyncStore = new SessionSyncStore(
  new Directory(Paths.document, 'MockMateSessionSync').uri,
  sessionSyncStorage,
)
