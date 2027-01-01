import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeStore, initStore } from '../store.js'

// Give each file-adapter suite an isolated store without copying environment
// setup and cleanup into every test file. Mongo-backed suites do not use this.
export async function useTemporaryFileStore(prefix) {
  const previous = {
    dataDir: process.env.MOCKMATE_DATA_DIR,
    mongoUri: process.env.MONGO_URI,
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  process.env.MOCKMATE_DATA_DIR = dir
  delete process.env.MONGO_URI
  try {
    await initStore()
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true })
    restoreEnvironment(previous)
    throw error
  }
  let cleaned = false
  return {
    dir,
    async cleanup() {
      if (cleaned) return
      cleaned = true
      try {
        await closeStore()
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
        restoreEnvironment(previous)
      }
    },
  }
}

function restoreEnvironment(previous) {
  if (previous.dataDir === undefined) delete process.env.MOCKMATE_DATA_DIR
  else process.env.MOCKMATE_DATA_DIR = previous.dataDir
  if (previous.mongoUri === undefined) delete process.env.MONGO_URI
  else process.env.MONGO_URI = previous.mongoUri
}
