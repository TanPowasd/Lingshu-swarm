/**
 * Backward-compatibility facade re-exporting WSL2 bridge primitives from `modules/proc`
 * and `modules/workspace`.
 *
 * @module dsh-swarm/wsl-bridge
 */

export {
  isWslPlatform,
  probeWslEnvironment,
  windowsPathToWslPath,
  wslPathToWindowsPath,
  type ProbeWslOptions,
} from './modules/proc/index.js'
export { buildTarArchive, extractTarArchiveToDir } from './modules/workspace/tar.js'
export * from './modules/workspace/git-wsl.js'
