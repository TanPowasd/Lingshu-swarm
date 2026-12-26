/**
 * Read the installed SDK and inspect two fresh DSH compositions.
 * Never load a user's profile, start a Web server or invoke a desktop tool.
 * Usage: node examples/skydive/inspect-host.mjs [runtime-directory]
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const runtime = resolve(process.argv[2] || process.env.LINGSHU_DSH_RUNTIME_DIR || join(root, 'env/win'))
const sdk = join(runtime, 'node_modules/@deepseek-ai')
const bin = join(sdk, 'dsh/lib/bin.js')
if (!existsSync(bin)) throw Error('Provide a DSH runtime directory containing node_modules/@deepseek-ai/dsh.')
const read = file => readFileSync(file, 'utf8')
const version = JSON.parse(read(join(sdk, 'dsh/package.json'))).version
const node = process.platform === 'win32' && existsSync(join(runtime, 'node/node.exe'))
  ? join(runtime, 'node/node.exe') : process.execPath

// Avoid inheriting credentials, model settings, preload hooks and personal DSH directories.
function dump(profile) {
  const temp = realpathSync.native(tmpdir())
  const cwd = mkdtempSync(join(temp, 'lingshu-skydive-check-'))
  try {
    const env = { HOME: cwd, USERPROFILE: cwd, DSH_TELEMETRY_DISABLED: '1', npm_config_offline: 'true', pnpm_config_offline: 'true' }
    for (const key of ['SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'OS', 'PATH', 'LANG']) {
      if (process.env[key]) env[key] = process.env[key]
    }
    for (const key of ['APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME',
      'TEMP', 'TMP', 'TMPDIR', 'DSH_HOME', 'DSH_AGENTS_HOME']) {
      env[key] = join(cwd, key)
      mkdirSync(env[key])
    }
    const result = spawnSync(node, [bin, '--profile', profile, '--dump-config'], {
      cwd, env, windowsHide: true, encoding: 'utf8', timeout: 30_000, maxBuffer: 8 * 1024 * 1024,
    })
    if (result.status !== 0) throw Error('Could not inspect the clean ' + profile + ' profile. Check the runtime and Node versions.')
    const ids = [...result.stdout.matchAll(/^\s*-\s+id:\s+['"]?([a-z0-9-]+)['"]?\s*$/gm)].map(match => match[1])
    if (!ids.length) throw Error('Unsupported DSH configuration dump format.')
    const allowed = ['ui-cua', 'cua-runtime', 'cua-provider-registry', 'cua-windows', 'cua-macos', 'cua-animations',
      'app-cast', 'frame-forwarding', 'speech-to-text', 'api-speech-to-text', 'ui-voice-input']
    return { declaredRows: allowed.filter(key => ids.includes(key)) }
  } finally {
    if (dirname(cwd) === temp && basename(cwd).startsWith('lingshu-skydive-check-') && realpathSync.native(cwd) === cwd) {
      rmSync(cwd, { recursive: true, force: true, maxRetries: 6 })
    }
  }
}

// These are source locations for review, never a substitute for live tool or permission checks.
const review = [
  ['provider', 'dsh-computer-use/src/index.ts', 'register(name: ComputerUseProviderName)'],
  ['inputDefaults', 'dsh-cua/src/index.ts', 'blockSystemInput: Schema.boolean()'],
  ['nativePreset', 'dsh-web-app/cua.patch.yml', 'agentPreset: ptc'],
  ['agentRouting', 'dsh-cua/src/tool-registration.ts', 'const modeOf ='],
  ['release', 'dsh-cua/src/tool-registration.ts', 'releaseInputs(agent: Agent)'],
  ['prepareEvent', 'dsh-cua/src/types.ts', "'cua/operation-prepare'"],
  ['guard', 'dsh-tools/src/index.ts', 'guard(guard: ToolGuard)'],
  ['preExecute', 'dsh-tools/src/events.ts', "'tools/pre-execute'"],
  ['bridge', 'dsh-cua/src/bridge.ts', 'function connectCua'],
  ['windowCapture', 'dsh-cua/src/types.ts', 'getScreenshot():'],
  ['speech', 'dsh-experimental-api-speech-to-text/src/index.ts', 'validateWave(audio,'],
  ['speechBundle', 'dsh-official-bundles/src/bundles.ts', 'dsh-experimental-voice-input-bundle'],
  ['imageRoute', 'dsh-llm-deepseek/src/images.ts', 'inputModalities?.includes'],
]
const references = Object.fromEntries(review.map(([key, file, needle]) => {
  const full = join(sdk, file)
  const index = existsSync(full) ? read(full).split(/\r?\n/).findIndex(line => line.includes(needle)) : -1
  return [key, { file, line: index === -1 ? null : index + 1 }]
}))
const ownPreset = join(root, 'packages/lingshu-ptc/src/preset.json')
console.log(JSON.stringify({
  runtime: version, platform: process.platform,
  scope: 'Fresh configuration declarations only. No model, microphone, screen, input or access grant was tested.',
  web: dump('web'), headless: dump('headless'),
  lingshuPreset: existsSync(ownPreset) ? JSON.parse(read(ownPreset)).id : null,
  references,
}, null, 2))
