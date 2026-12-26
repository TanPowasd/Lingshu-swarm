/**
 * `runners` microkernel module (`id: 'runners'`, `dependsOn: ['proc']`).
 *
 * @module dsh-swarm/modules/runners
 */

import { createServiceToken, type SwarmModule } from '../../kernel/index.js'
import { ExternalCliWorkerRunner } from './cli-runner.js'
import { WorkerRunnerRegistry } from './registry.js'

export {
  computeUsageCostUsd,
  formatRuntimeEnvLabel,
  type CliCommandPlan,
  type ExternalWorkerTurnInput,
  type ExternalWorkerTurnResult,
  type ExternalWorkerUsageEvent,
  type ParsedStreamEvent,
  type ProbeAgentsOptions,
  type WorkerRunner,
  type WslGitTarget,
} from './types.js'
export { buildCliCommand, parseCliStreamEvent, probeAvailableAgents } from './cli-command.js'
export {
  collectChangedFilesAfterTurn,
  enforceReadOnlyCleanTree,
  execGitText,
  isSafeRepoRelPath,
  snapshotDirtyFiles,
} from './clean-tree.js'
export { ExternalCliWorkerRunner } from './cli-runner.js'
export {
  buildWslBridgeProxySource,
  convertOpenAiChatBodyToGenerateOptions,
  createOpenAiSseState,
  forwardHostLlmRequest,
  runWslBridgedDshTurn,
  streamChunkToOpenAiSseEvents,
  toOpenAiWireUsage,
  type OpenAiSseState,
  type OpenAiWireUsage,
} from './wsl-llm-bridge.js'
export { WorkerRunnerRegistry } from './registry.js'
export {
  killChildProcessTree as killProcessTree,
  resolveWin32Command,
  scrubExternalEnv,
} from '../proc/index.js'

export const CLI_RUNNER_TOKEN = createServiceToken<ExternalCliWorkerRunner>('swarm.cliRunner')
export const RUNNER_REGISTRY_TOKEN = createServiceToken<WorkerRunnerRegistry>('swarm.runnerRegistry')

export function createRunnersModule(): SwarmModule {
  let cliRunner: ExternalCliWorkerRunner | undefined
  let registry: WorkerRunnerRegistry | undefined
  return {
    id: 'runners',
    dependsOn: ['proc'],
    description: 'Unified WorkerRunner registry for heterogeneous external CLI & ACP workers (host & WSL2 ext4).',
    setup(kctx) {
      cliRunner = new ExternalCliWorkerRunner()
      registry = new WorkerRunnerRegistry()
      registry.register(cliRunner)
      kctx.provide(CLI_RUNNER_TOKEN, cliRunner)
      kctx.provide(RUNNER_REGISTRY_TOKEN, registry)
      kctx.onDispose(async () => {
        await registry?.disposeAll()
        cliRunner = undefined
        registry = undefined
      })
    },
  }
}
