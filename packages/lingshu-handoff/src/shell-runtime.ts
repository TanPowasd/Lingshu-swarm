/**
 * Thin backward-compatibility facade re-exporting `src/modules/proc/*`.
 * All OS primitives live solely inside `src/modules/proc/`.
 *
 * @module dsh-swarm/shell-runtime
 */

export * from './modules/proc/distro.js'
export * from './modules/proc/env.js'
export * from './modules/proc/prune.js'
export * from './modules/proc/pwsh.js'
export * from './modules/proc/exec.js'
