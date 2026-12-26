/**
 * Explicit opt-in read-only `~/.cc-switch/cc-switch.db` importer via built-in `node:sqlite`.
 * Enforces strict path validation (no NUL, UNC, ADS, `..`, non-DB extensions, or oversized files)
 * and masks all API keys before returning preview candidates.
 *
 * @module dsh-swarm/modules/router/cc-switch-import
 */

import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import type {
  CcSwitchImportResult,
  CcSwitchProviderCandidate,
  RoutingPreset,
} from '../../protocol/index.js'
import { maskApiKey } from './circuit.js'

const MAX_CC_SWITCH_DB_BYTES = 64 * 1024 * 1024
const ALLOWED_SQLITE_EXTS = new Set(['.db', '.sqlite', '.sqlite3'])

export function validateSqliteDbPath(dbPath: string): string | undefined {
  if (dbPath.includes('\0')) {
    return '数据库路径包含非法空字节。'
  }
  if (dbPath.startsWith('\\\\') || dbPath.startsWith('//')) {
    return '拒绝访问 UNC 网络共享路径（防止凭据外泄）。'
  }
  const colonIdx = dbPath.indexOf(':')
  if (colonIdx !== -1) {
    const isWinDrive = colonIdx === 1 && /^[a-zA-Z]$/.test(dbPath[0]!)
    if (!isWinDrive || dbPath.indexOf(':', colonIdx + 1) !== -1) {
      return '拒绝访问包含 NTFS 备用数据流或非法冒号的路径。'
    }
  }
  const segments = dbPath.split(/[/\\]/)
  if (segments.some(seg => seg === '..')) {
    return '拒绝包含 ".." 目录穿越段的数据库路径。'
  }
  const ext = extname(dbPath).toLowerCase()
  if (!ALLOWED_SQLITE_EXTS.has(ext)) {
    return `仅允许只读打开 .db / .sqlite / .sqlite3 文件（收到 "${ext || '无扩展名'}"）。`
  }
  return undefined
}

interface SqliteStatementLike {
  all: (...params: unknown[]) => unknown[]
}

interface SqliteDatabaseLike {
  prepare: (sql: string) => SqliteStatementLike
  close: () => void
}

type SqliteModuleLike = {
  DatabaseSync: new (path: string, options?: { readonly readOnly?: boolean }) => SqliteDatabaseLike
}

function parseJsonObjectSafe(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return raw as Record<string, unknown>
  }
  if (typeof raw !== 'string' || raw.trim().length === 0) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return {}
  } catch {
    return {}
  }
}

function detectCcSwitchProtocol(
  appType: string,
  baseUrl: string | undefined,
  settings: Record<string, unknown>,
): CcSwitchProviderCandidate['protocol'] {
  const explicit = typeof settings.protocol === 'string'
    ? settings.protocol
    : (typeof settings.api === 'string' ? settings.api : '')
  const haystack = `${appType} ${explicit} ${baseUrl ?? ''}`.toLowerCase()
  if (haystack.includes('anthropic') || appType.toLowerCase() === 'claude') return 'anthropic-messages'
  if (haystack.includes('gemini') || haystack.includes('generativelanguage')) return 'google-generative-ai'
  if (haystack.includes('responses') || appType.toLowerCase() === 'codex') return 'openai-responses'
  if (haystack.includes('openai') || haystack.includes('deepseek') || haystack.includes('chat/completions')) {
    return 'openai-completions'
  }
  return 'unknown'
}

function extractModelsFromSettings(settings: Record<string, unknown>): string[] {
  const models: string[] = []
  const pushIfString = (v: unknown): void => {
    if (typeof v === 'string' && v.trim().length > 0 && !models.includes(v.trim())) {
      models.push(v.trim())
    }
  }
  pushIfString(settings.model)
  pushIfString(settings.defaultModel)
  if (Array.isArray(settings.models)) {
    for (const item of settings.models) {
      if (typeof item === 'string') pushIfString(item)
      else if (typeof item === 'object' && item !== null && 'id' in item) pushIfString(item.id)
    }
  }
  if (typeof settings.env === 'object' && settings.env !== null) {
    const env = settings.env as Record<string, unknown>
    pushIfString(env.ANTHROPIC_MODEL)
    pushIfString(env.ANTHROPIC_SMALL_FAST_MODEL)
    pushIfString(env.OPENAI_MODEL)
    pushIfString(env.GEMINI_MODEL)
  }
  return models
}

function extractBaseUrlAndKey(settings: Record<string, unknown>): { baseUrl?: string; apiKey?: string } {
  let baseUrl: string | undefined
  let apiKey: string | undefined
  const env = typeof settings.env === 'object' && settings.env !== null
    ? (settings.env as Record<string, unknown>)
    : {}
  for (const cand of [
    settings.baseUrl,
    settings.baseURL,
    settings.base_url,
    settings.endpoint,
    env.ANTHROPIC_BASE_URL,
    env.OPENAI_BASE_URL,
    env.GOOGLE_GEMINI_BASE_URL,
  ]) {
    if (typeof cand === 'string' && cand.trim().length > 0) {
      baseUrl = cand.trim()
      break
    }
  }
  for (const cand of [
    settings.apiKey,
    settings.api_key,
    settings.authToken,
    env.ANTHROPIC_AUTH_TOKEN,
    env.ANTHROPIC_API_KEY,
    env.OPENAI_API_KEY,
    env.GEMINI_API_KEY,
    env.DEEPSEEK_API_KEY,
  ]) {
    if (typeof cand === 'string' && cand.trim().length > 0) {
      apiKey = cand.trim()
      break
    }
  }
  return { baseUrl, apiKey }
}

export async function importFromCcSwitchDb(
  options: {
    readonly dbPath?: string
    readonly dryRun?: boolean
    readonly selectedIds?: readonly string[]
  } | undefined,
  deps: {
    readonly threshold: number
    readonly cooldownMs: number
    readonly onImportedPreset: (preset: RoutingPreset) => void
  },
): Promise<CcSwitchImportResult> {
  const dbPath = (options?.dbPath && options.dbPath.trim().length > 0)
    ? options.dbPath.trim()
    : join(homedir(), '.cc-switch', 'cc-switch.db')
  const dryRun = options?.dryRun !== false

  const fail = (found: boolean, error: string): CcSwitchImportResult => ({
    ok: false,
    dryRun,
    dbPath,
    found,
    candidates: [],
    importedIds: [],
    skippedIds: [],
    warnings: [],
    error,
  })

  const pathError = validateSqliteDbPath(dbPath)
  if (pathError !== undefined) return fail(false, pathError)

  if (!existsSync(dbPath)) {
    return {
      ok: true,
      dryRun,
      dbPath,
      found: false,
      candidates: [],
      importedIds: [],
      skippedIds: [],
      warnings: ['未找到指定的 CC Switch SQLite 数据库文件。'],
    }
  }

  try {
    const st = statSync(dbPath)
    if (!st.isFile()) return fail(true, '指定路径不是常规文件。')
    if (st.size > MAX_CC_SWITCH_DB_BYTES) {
      return fail(true, `数据库文件超过 ${MAX_CC_SWITCH_DB_BYTES / (1024 * 1024)} MiB 安全上限。`)
    }
  } catch (err) {
    return fail(false, err instanceof Error ? err.message : String(err))
  }

  let db: SqliteDatabaseLike | undefined
  const warnings: string[] = []
  const candidates: CcSwitchProviderCandidate[] = []

  try {
    const sqliteMod = (await import('node:sqlite')) as unknown as SqliteModuleLike
    db = new sqliteMod.DatabaseSync(dbPath, { readOnly: true })

    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name?: unknown }>
    if (!tables.some(t => String(t.name ?? '') === 'providers')) {
      return {
        ok: true,
        dryRun,
        dbPath,
        found: true,
        candidates: [],
        importedIds: [],
        skippedIds: [],
        warnings: ['数据库不含 providers 表，未读取到可导入供应商。'],
      }
    }

    const cols = db.prepare('PRAGMA table_info(providers)').all() as Array<{ name?: unknown }>
    const colSet = new Set(cols.map(c => String(c.name ?? '')))
    const selectCols = ['id', 'name']
    for (const optCol of ['app_type', 'settings_config', 'category', 'is_current', 'sort_index', 'enabled', 'meta']) {
      if (colSet.has(optCol)) selectCols.push(optCol)
    }

    const rows = db.prepare(`SELECT ${selectCols.join(', ')} FROM providers`).all() as Array<Record<string, unknown>>
    const selectedSet = options?.selectedIds ? new Set(options.selectedIds) : undefined

    for (const row of rows) {
      const id = String(row.id ?? '').trim()
      if (!id) continue
      const name = String(row.name ?? id).trim() || id
      const appType = String(row.app_type ?? 'unknown').trim() || 'unknown'
      const settings = parseJsonObjectSafe(row.settings_config)
      const { baseUrl, apiKey } = extractBaseUrlAndKey(settings)
      const protocol = detectCcSwitchProtocol(appType, baseUrl, settings)
      const models = extractModelsFromSettings(settings)
      const enabled = row.enabled === undefined ? true : Boolean(row.enabled)
      const priority = typeof row.sort_index === 'number' && Number.isFinite(row.sort_index)
        ? Math.max(0, Math.trunc(row.sort_index))
        : undefined

      candidates.push({
        id,
        name,
        appType,
        protocol,
        ...(baseUrl !== undefined ? { baseUrl } : {}),
        models,
        hasApiKey: apiKey !== undefined && apiKey.length > 0,
        ...(apiKey !== undefined && apiKey.length > 0 ? { apiKeyMasked: maskApiKey(apiKey) } : {}),
        enabled,
        ...(priority !== undefined ? { priority } : {}),
        selected: selectedSet !== undefined ? selectedSet.has(id) : enabled,
      })
    }
  } catch (err) {
    return fail(true, err instanceof Error ? err.message : String(err))
  } finally {
    try {
      db?.close()
    } catch {
      // Ignore close error
    }
  }

  const importedIds: string[] = []
  const skippedIds: string[] = []
  if (!dryRun) {
    const selectedSet = options?.selectedIds ? new Set(options.selectedIds) : undefined
    const fallbackModels: string[] = []
    for (const c of candidates) {
      const chosen = selectedSet !== undefined ? selectedSet.has(c.id) : c.enabled !== false
      if (!chosen) {
        skippedIds.push(c.id)
        continue
      }
      importedIds.push(c.id)
      for (const m of c.models) {
        const spec = `${c.name}/${m}`
        if (!fallbackModels.includes(spec)) fallbackModels.push(spec)
      }
    }
    if (importedIds.length > 0) {
      deps.onImportedPreset({
        id: 'cc-switch-imported',
        name: 'CC Switch 导入',
        description: `由只读 SQLite 导入 ${importedIds.length} 个供应商元数据（密钥仍需在 DSH 配置中安全管理）。`,
        ...(fallbackModels.length > 0 ? { fallbackChain: fallbackModels } : {}),
        circuitBreakerThreshold: deps.threshold,
        circuitBreakerCooldownMs: deps.cooldownMs,
      })
      warnings.push('已仅导入脱敏供应商元数据与模型优先级，明文 API Key 未写入日志或仓库。')
    }
  }

  return {
    ok: true,
    dryRun,
    dbPath,
    found: true,
    candidates,
    importedIds,
    skippedIds,
    warnings,
  }
}
