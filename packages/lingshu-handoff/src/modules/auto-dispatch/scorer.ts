/**
 * Zero-token local heuristic scorer (`<5ms`) deciding single-agent vs Swarm handoff.
 * Never spawns subprocesses or invokes cloud LLMs; optional directory sizing uses a
 * bounded, cached `readdirSync` BFS walk.
 *
 * @module dsh-swarm/modules/auto-dispatch/scorer
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_AUTO_DISPATCH_THRESHOLD,
  DEFAULT_SWARM_CONFIG,
  type AutoDispatchDecision,
  type AutoDispatchMode,
  type AutoDispatchVerdict,
  type DshSwarmConfig,
  type HandoffMode,
} from '../../protocol/index.js'

const REPO_SCAN_CACHE_TTL_MS = 60_000
const REPO_SCAN_MAX_FILES = 250
const REPO_SCAN_MAX_DEPTH = 3
const SKIP_DIRS = new Set(['node_modules', '.git', '.dsh-swarm', 'dist', 'lib', 'build', 'coverage', '.next', 'target'])

const EXPLICIT_REFUSAL_RE = /(?:不要开蜂群|不用蜂群|别开蜂群|关闭蜂群|单代理|仅用单代理|no\s+swarm|don'?t\s+use\s+swarm|single\s+agent\s+only)/i
const MOD_VERB_RE = /(?:修改|实现|修复|新增|添加|重构|重写|拆分|构建|编写|优化|删除|移除|迁移|集成|落地|同步|更新|开发|部署|调试|完善|改造|审查|审计|排查|压测|fix|implement|add|refactor|build|write|create|update|migrate|integrate|remove|delete|rename|port|patch|optimize|debug|audit)/i
const QA_CUE_RE = /(?:是什么|为什么|怎么|如何|解释|介绍|总结一下|进度|状态|查看|看一下|含义|区别|explain|what\s+is|why\s+does|how\s+do|summarize|status|\?$|\？$)/i
const PARALLEL_RE = /(?:并行|并发|多代理|蜂群|拆成|分工|异构|(?<![A-Za-z0-9_-])(?:swarm|parallel|concurrent|multi-?agent|verifier|critic)(?![A-Za-z0-9_-])|claude\s*\+\s*codex|codex.*review)/i
const MULTI_MODULE_RE = /(?:多模块|多个文件|多个模块|各模块|前后端|全栈|端到端|三切片|四模块|切片|multiple\s+(?:files|modules)|across\s+\d+|full-?stack|end-?to-?end|frontend.*backend|api.*ui)/i
const FILE_REF_RE = /[\w./-]+\.(?:ts|tsx|js|mjs|cjs|py|go|rs|java|css|yml|yaml|json)\b/gi
const LIST_ITEM_RE = /(?:^|\n)\s*(?:\d+[.)、]|[-*]\s+)/g
const REFACTOR_ARCH_RE = /(?:重构|迁移|架构|refactor|migrate|architecture)/i
const SECURITY_AUDIT_RE = /(?:安全审计|漏洞|竞态|原型污染|盲审|隔离|回滚|工作树|回归|压测|security\s+audit|race\s+condition|prototype\s+pollution|isolation|rollback|regression|stress\s+test)/i
const INDEPENDENT_REVIEW_RE = /(?:独立审查|对抗|盲审|独立验收|(?<![A-Za-z0-9_-])(?:adversarial|blind\s+(?:review|audit)|critic|verifier)(?![A-Za-z0-9_-]))/i

const LAYER_PATTERNS: ReadonlyArray<{ readonly label: string; readonly re: RegExp }> = [
  { label: 'backend', re: /(?:后端|接口|服务|内核|协议|数据库|backend|api|server|kernel|protocol|schema|db)/i },
  { label: 'frontend', re: /(?:前端|界面|页面|样式|组件|抽屉|frontend|ui|css|component|drawer|dag)/i },
  { label: 'tests', re: /(?:单测|测试|回归|验收|e2e|test|vitest|jest|pytest|spec)/i },
  { label: 'docs', re: /(?:文档|说明|readme|docs|documentation|changelog)/i },
]

const repoSizeCache = new Map<string, { readonly count: number; readonly expiresAt: number }>()

/** Lightweight cached file counter capped at 250 files / depth 3 (zero subprocess spawn). */
export function countRepoFilesCached(cwd: string, now = Date.now()): number | undefined {
  const key = cwd.trim()
  if (!key) return undefined
  const hit = repoSizeCache.get(key)
  if (hit !== undefined && now < hit.expiresAt) return hit.count
  let count = 0
  const queue: Array<{ readonly dir: string; readonly depth: number }> = [{ dir: key, depth: 0 }]
  try {
    while (queue.length > 0 && count < REPO_SCAN_MAX_FILES) {
      const current = queue.shift()!
      const entries = readdirSync(current.dir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (current.depth < REPO_SCAN_MAX_DEPTH && !SKIP_DIRS.has(entry.name)) {
            queue.push({ dir: join(current.dir, entry.name), depth: current.depth + 1 })
          }
        } else {
          count += 1
          if (count >= REPO_SCAN_MAX_FILES) break
        }
      }
    }
  } catch {
    return undefined
  }
  repoSizeCache.set(key, { count, expiresAt: now + REPO_SCAN_CACHE_TTL_MS })
  if (repoSizeCache.size > 64) {
    const oldest = repoSizeCache.keys().next().value
    if (oldest !== undefined) repoSizeCache.delete(oldest)
  }
  return count
}

export interface EvaluateAutoDispatchInput {
  readonly prompt: string
  readonly cwd?: string
  readonly config?: Partial<Pick<DshSwarmConfig, 'autoDispatchMode' | 'autoDispatchThreshold'>>
  readonly modeOverride?: AutoDispatchMode
  readonly force?: boolean
  readonly fromHandoff?: boolean
  readonly repoFileCount?: number
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value)))
}

function uniqueFileMentions(prompt: string): number {
  const matches = prompt.match(FILE_REF_RE)
  if (!matches) return 0
  return new Set(matches.map(m => m.toLowerCase())).size
}

function buildSavingsHint(verdict: AutoDispatchVerdict): string {
  if (verdict === 'single') {
    return '实测单代理在小型/单模块任务上更快更省（~104k–386k tok，谷价约 $0.01–$0.016）。'
  }
  return '预计多模块隔离与联合影子验证收益高于并行开销（注：Swarm 通常增加约 6–13× Token，谷价单次约 $0.05–$0.09）。'
}

/** Pure local heuristic scorer evaluating whether a task warrants Swarm orchestration (`<5ms`, 0 LLM tokens). */
export function evaluateTaskForSwarm(input: EvaluateAutoDispatchInput): AutoDispatchDecision {
  const t0 = performance.now()
  const now = Date.now()
  const prompt = input.prompt.trim()
  const mode: AutoDispatchMode = input.modeOverride ?? input.config?.autoDispatchMode ?? DEFAULT_SWARM_CONFIG.autoDispatchMode
  const threshold = clampScore(input.config?.autoDispatchThreshold ?? DEFAULT_AUTO_DISPATCH_THRESHOLD)

  const finalize = (partial: {
    score: number; verdict: AutoDispatchVerdict; shouldUseSwarm: boolean; reasons: string[]
    recommendedMode: HandoffMode; recommendedWorkers: number; forced?: boolean; downgradedFromHandoff?: boolean
  }): AutoDispatchDecision => ({
    score: clampScore(partial.score), threshold, verdict: partial.verdict, shouldUseSwarm: partial.shouldUseSwarm,
    reasons: partial.reasons, recommendedMode: partial.recommendedMode,
    recommendedWorkers: Math.max(2, Math.min(4, partial.recommendedWorkers)),
    savingsHint: buildSavingsHint(partial.verdict),
    ...(partial.forced === true ? { forced: true } : {}),
    ...(partial.downgradedFromHandoff === true ? { downgradedFromHandoff: true } : {}),
    evaluatedAt: now,
    elapsedMs: Math.round(Math.max(0, performance.now() - t0) * 100) / 100,
  })

  if (input.force === true) {
    return finalize({
      score: 100, verdict: 'auto_swarm', shouldUseSwarm: true,
      reasons: ['已显式指定强制启动 Swarm（--force）'],
      recommendedMode: SECURITY_AUDIT_RE.test(prompt) ? 'boost' : 'teamwork',
      recommendedWorkers: 3, forced: true,
    })
  }
  if (prompt.length === 0) {
    return finalize({ score: 0, verdict: 'single', shouldUseSwarm: false, reasons: ['任务文本为空，保持单代理'], recommendedMode: 'fast', recommendedWorkers: 2 })
  }
  if (EXPLICIT_REFUSAL_RE.test(prompt)) {
    return finalize({ score: 0, verdict: 'single', shouldUseSwarm: false, reasons: ['用户显式要求单代理执行（硬否决）'], recommendedMode: 'fast', recommendedWorkers: 2 })
  }

  const hasParallel = PARALLEL_RE.test(prompt)
  const hasModVerb = MOD_VERB_RE.test(prompt)
  const hasQaCue = QA_CUE_RE.test(prompt)
  const listCount = prompt.match(LIST_ITEM_RE)?.length ?? 0
  const fileCount = uniqueFileMentions(prompt)
  const hasMultiModule = MULTI_MODULE_RE.test(prompt)
  const hasRefactor = REFACTOR_ARCH_RE.test(prompt)
  const hasSecurity = SECURITY_AUDIT_RE.test(prompt)
  const hasIndependentReview = INDEPENDENT_REVIEW_RE.test(prompt)
  const matchedLayers = LAYER_PATTERNS.filter(l => l.re.test(prompt)).length

  if (!hasModVerb && hasQaCue) {
    return finalize({ score: 0, verdict: 'single', shouldUseSwarm: false, reasons: ['纯问答/状态查询（无代码修改意图），无需蜂群'], recommendedMode: 'fast', recommendedWorkers: 2 })
  }
  if (prompt.length < 24 && !hasParallel && !hasMultiModule && !hasRefactor && !hasSecurity && fileCount < 2 && listCount < 2) {
    return finalize({
      score: 0, verdict: 'single', shouldUseSwarm: false,
      reasons: ['极短指令且无多模块/并行信号，保持单代理更省更快'], recommendedMode: 'fast', recommendedWorkers: 2,
      ...(input.fromHandoff && mode === 'auto' ? { downgradedFromHandoff: true } : {}),
    })
  }

  let score = 0
  const reasons: string[] = []

  if (hasParallel) {
    score += 45
    reasons.push('含显式并行/多代理/异构协作信号（+45）')
  }

  let structureBonus = 0
  if (listCount >= 3) {
    structureBonus = Math.max(structureBonus, 35)
    reasons.push(`检测到 ${listCount} 项编号/列表子任务（+35）`)
  } else if (listCount === 2) {
    structureBonus = Math.max(structureBonus, 20)
    reasons.push('检测到 2 项列表子任务（+20）')
  }
  if (fileCount >= 3) {
    const pts = 30
    if (pts >= structureBonus) reasons.push(`涉及 ${fileCount} 个具体源码/配置文件（+30）`)
    structureBonus = Math.max(structureBonus, pts)
  } else if (fileCount === 2 && structureBonus < 15) {
    structureBonus = 15
    reasons.push('涉及 2 个具体文件（+15）')
  }
  if (hasMultiModule && structureBonus < 25) {
    structureBonus = 25
    reasons.push('涉及多模块/全栈/切片协作（+25）')
  } else if (hasMultiModule && structureBonus < 40) {
    structureBonus = Math.min(40, structureBonus + 5)
    reasons.push('叠加多模块解耦边界信号（+5）')
  }
  score += Math.min(40, structureBonus)

  if (matchedLayers >= 3) {
    score += 30
    reasons.push(`跨 ${matchedLayers} 个工程层级（如代码/测试/文档/UI）（+30）`)
  } else if (matchedLayers === 2) {
    score += 20
    reasons.push('跨 2 个工程层级协作（+20）')
  } else if (hasRefactor) {
    score += 15
    reasons.push('涉及架构重构/迁移改动（+15）')
  }

  if (hasSecurity) {
    const pts = hasIndependentReview ? 25 : 20
    score += pts
    reasons.push(hasIndependentReview ? '涉及安全审计/回归与独立盲审验收（+25）' : '涉及安全审计/隔离回滚/回归验证（+20）')
  }

  if (score > 0) {
    const repoFiles = input.repoFileCount ?? (input.cwd ? countRepoFilesCached(input.cwd, now) : undefined)
    if (repoFiles !== undefined && repoFiles >= 60) {
      score += 10
      reasons.push(`仓库规模较大（>=${repoFiles} 文件，+10）`)
    } else if (repoFiles !== undefined && repoFiles >= 25) {
      score += 5
      reasons.push(`仓库规模中等（${repoFiles} 文件，+5）`)
    }
  }

  score = clampScore(score)
  if (reasons.length === 0) reasons.push('单一局部改动，无明显并行收益')

  const recommendedMode: HandoffMode = (score >= 80 || (hasSecurity && hasMultiModule))
    ? 'teamwork'
    : (hasSecurity || hasIndependentReview ? 'boost' : (score < 50 ? 'fast' : 'swarm'))
  const recommendedWorkers = score >= 85 ? 4 : (score >= 70 ? 3 : 2)

  let verdict: AutoDispatchVerdict = 'single'
  let shouldUseSwarm = false
  let downgradedFromHandoff = false

  if (mode === 'off') {
    verdict = 'single'
    shouldUseSwarm = false
  } else if (mode === 'suggest') {
    if (score >= threshold) {
      verdict = 'suggest_swarm'
      shouldUseSwarm = true
    }
  } else {
    const autoThreshold = Math.min(100, Math.max(threshold + 10, 70))
    if (score >= autoThreshold) {
      verdict = 'auto_swarm'
      shouldUseSwarm = true
    } else if (input.fromHandoff && score < 35) {
      verdict = 'single'
      shouldUseSwarm = false
      downgradedFromHandoff = true
      reasons.push(`全自动模式下评分 ${score} < 35，已自动降级单代理以节省开销（可加 --force 强制）`)
    }
  }

  return finalize({
    score,
    verdict,
    shouldUseSwarm,
    reasons,
    recommendedMode,
    recommendedWorkers,
    ...(downgradedFromHandoff ? { downgradedFromHandoff: true } : {}),
  })
}
