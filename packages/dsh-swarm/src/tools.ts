/**
 * Backward-compatible thin facade for `dsh-swarm/tools`.
 * Canonical implementation lives under `src/adapter/tool-adapter.ts` & `src/adapter/tool-handlers.ts`.
 *
 * @module dsh-swarm/tools
 */

export * from './adapter/tool-adapter.js'
export {
  compileArchitectureLessonsSection,
  finalizeSuccessfulLand,
} from './adapter/tool-handlers.js'
