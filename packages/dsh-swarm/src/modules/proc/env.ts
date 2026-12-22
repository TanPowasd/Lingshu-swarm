/**
 * Single canonical subprocess environment scrubbers (`scrubVerifyEnv` & `scrubExternalEnv`).
 *
 * @module dsh-swarm/modules/proc/env
 */

import type { ExternalAgentKind } from '../../protocol/index.js'

const SECRET_ENV_KEY_RE = /(?:KEY|PASSWORD|SECRET|TOKEN)/i
const DSH_ENV_KEY_RE = /^DSH_/i

const COMMON_SAFE_ENV_KEYS = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR',
  'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME',
  'XDG_DATA_HOME', 'XDG_STATE_HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'NO_COLOR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'USER', 'USERNAME', 'SHELL',
  'PROGRAMFILES', 'PROGRAMFILES(X86)', 'COMMONPROGRAMFILES',
])

const VENDOR_ALLOWED_ENV_PREFIXES: Record<ExternalAgentKind, readonly string[]> = {
  dsh: ['DEEPSEEK_', 'OPENAI_', 'ANTHROPIC_', 'GEMINI_', 'GOOGLE_API_KEY'],
  claude: ['ANTHROPIC_', 'CLAUDE_'],
  codex: ['OPENAI_', 'CODEX_'],
  gemini: ['GEMINI_', 'GOOGLE_API_KEY', 'GOOGLE_GENAI_'],
  opencode: ['OPENCODE_', 'OPENAI_', 'ANTHROPIC_', 'DEEPSEEK_', 'GEMINI_'],
  acp: ['ACP_'],
}

/**
 * Build a scrubbed environment for untrusted repo verification commands so host API keys,
 * secrets, tokens, password vars, and `DSH_*` internals are never leaked to test subprocesses.
 */
export function scrubVerifyEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v === undefined) continue
    if (SECRET_ENV_KEY_RE.test(k) || DSH_ENV_KEY_RE.test(k)) continue
    clean[k] = v
  }
  clean.CI = '1'
  clean.PYTHONUTF8 = '1'
  clean.LANG = clean.LANG || 'C.UTF-8'
  return clean
}

/**
 * Strip `DSH_*`, `LINGSHU_*`, and unrelated vendor secrets before spawning an external CLI worker.
 */
export function scrubExternalEnv(
  kind: ExternalAgentKind,
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { CI: '1', PYTHONUTF8: '1', LANG: 'C.UTF-8' }
  const allowedPrefixes = VENDOR_ALLOWED_ENV_PREFIXES[kind]
  for (const [key, val] of Object.entries(baseEnv)) {
    if (val === undefined) continue
    const upper = key.toUpperCase()
    if (upper.startsWith('DSH_') || upper.startsWith('LINGSHU_')) continue
    if (COMMON_SAFE_ENV_KEYS.has(upper)) {
      out[key] = val
      continue
    }
    if (allowedPrefixes.some(prefix => upper.startsWith(prefix))) {
      out[key] = val
    }
  }
  return out
}
