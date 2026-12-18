// Expo/Metro must explicitly watch the repository's runtime-neutral shared
// contracts. The mobile app imports them through relative paths outside its
// project root; relying on the caller's working directory makes CI and EAS
// builds resolve a different graph.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDefaultConfig } from 'expo/metro-config'

const projectRoot = path.dirname(fileURLToPath(import.meta.url))
const workspaceRoot = path.resolve(projectRoot, '..')
const config = getDefaultConfig(projectRoot)

config.watchFolders = [...new Set([
  projectRoot,
  workspaceRoot,
  ...(config.watchFolders || []),
])]
// Prefer the mobile lockfile's React Native/Expo copies, then the root
// lockfile's dependencies for shared tooling. Do not resolve a second React
// copy from an unrelated parent directory.
config.resolver.nodeModulesPaths = [...new Set([
  path.join(projectRoot, 'node_modules'),
  path.join(workspaceRoot, 'node_modules'),
  ...(config.resolver.nodeModulesPaths || []),
])]

export default config
