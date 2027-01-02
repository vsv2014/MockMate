import { Directory, File, Paths } from 'expo-file-system'
import { LocalRecordingStore, type LocalRecordingFileSystem } from './localRecordings'

// File-to-file operations keep audio bytes out of the JavaScript heap. These paths
// live under the app's private documents directory and are split by account ID.
export const expoFileSystem: LocalRecordingFileSystem = {
  async ensureDirectory(path) {
    const directory = new Directory(path)
    if (!directory.exists) directory.create({ idempotent: true, intermediates: true })
  },
  async list(path) {
    return new Directory(path).list().map(item => ({
      name: item.name,
      uri: item.uri,
      isDirectory: item instanceof Directory,
    }))
  },
  async readText(path) { return new File(path).text() },
  async writeText(path, text) {
    const file = new File(path)
    file.create({ intermediates: true, overwrite: true })
    file.write(text)
  },
  async copy(source, destination) { await new File(source).copy(new File(destination)) },
  async info(path) {
    const info = new File(path).info()
    return { exists: info.exists, size: Number(info.size) || 0 }
  },
  async remove(path) {
    const directory = new Directory(path)
    if (directory.exists) { directory.delete(); return }
    const file = new File(path)
    if (file.exists) file.delete()
  },
}

export const localRecordingStore = new LocalRecordingStore(
  new Directory(Paths.document, 'MockMateRecordings').uri,
  expoFileSystem,
)

export async function discardTemporaryRecording(uri: string) {
  const cachePrefix = `${Paths.cache.uri.replace(/\/+$/, '')}/`
  if (!String(uri || '').startsWith(cachePrefix)) return
  const temporary = new File(uri)
  if (temporary.exists) temporary.delete()
}
