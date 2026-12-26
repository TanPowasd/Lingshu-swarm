/**
 * Thin backward-compatibility facade for `src/modules/store-board` (store exports).
 *
 * @module dsh-swarm/store
 */

export * from './modules/store-board/jsonl.js'
export * from './modules/store-board/state-projection.js'
export * from './modules/store-board/summary-projection.js'
export * from './modules/store-board/store.js'
export { STORE_TOKEN } from './modules/store-board/index.js'
