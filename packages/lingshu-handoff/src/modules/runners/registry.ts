/**
 * Unified `WorkerRunnerRegistry` mapping parsed runtime specs onto external CLI/ACP backends.
 *
 * @module dsh-swarm/modules/runners/registry
 */

import type { ParsedAgentRuntime } from '../../protocol/index.js'
import type { WorkerRunner } from './types.js'

export class WorkerRunnerRegistry {
  private readonly runners: WorkerRunner[] = []

  register(runner: WorkerRunner): void {
    const idx = this.runners.findIndex(r => r.id === runner.id)
    if (idx === -1) this.runners.push(runner)
    else this.runners[idx] = runner
  }

  resolve(spec: ParsedAgentRuntime): WorkerRunner | undefined {
    return this.runners.find(r => r.supports(spec))
  }

  list(): readonly WorkerRunner[] {
    return [...this.runners]
  }

  async cancelAllForRoot(rootSessionId: string): Promise<void> {
    await Promise.allSettled(this.runners.map(r => r.cancelAllForRoot(rootSessionId)))
  }

  async disposeAll(): Promise<void> {
    await Promise.allSettled(this.runners.map(r => r.disposeAll()))
  }
}
