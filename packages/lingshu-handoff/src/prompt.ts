/**
 * Thin backward-compatible public facade for the modular `dsh-swarm` prompt subsystem.
 *
 * All implementation lives under `./modules/prompt/` (`notebook.ts`, `coordinator.ts`,
 * `worker.ts`, and `index.ts` providing `PROMPT_TOKEN` & `createPromptModule`).
 *
 * @module dsh-swarm/prompt
 */

export * from './modules/prompt/index.js'
