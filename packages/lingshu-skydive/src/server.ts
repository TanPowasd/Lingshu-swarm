import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type SpeechController from '@deepseek-ai/dsh-experimental-api-speech-to-text'
import type { NativeModuleSetup } from 'dsh-swarm/platform'
import type { z } from 'zod'
import { localBinding, models, selected, sessionBinding } from './model.js'
import { executable } from './browser/pipe.js'
import { openBrowser } from './browser/index.js'
import { TabPicker } from './browser/paired-tab.js'
import { WindowPicker, compiler } from './windows/index.js'
import { WindowsAccess } from './windows/access.js'
import { ops, settingsSchema } from './settings.js'
import { Workbench } from './workbench.js'
import { active, asMessage, requireThat } from './types.js'
import type { Capabilities } from './types.js'

const setup: NativeModuleSetup = ({ host, settings, rpc, command, signal, onDispose }) => {
  const env = process.env.LINGSHU_SKYDIVE_WINDOWS?.split(',').map(s => s.trim()).filter(Boolean)
  const parsed = settingsSchema.safeParse({ windowsApps: env, ...settings })
  requireThat(parsed.success, '请检查 Skydive 的 windowsApps、pages、browserTabs 和 localModels 配置。')
  const { windowsApps, pages, localModels, browserTabs } = parsed.data
  const picker = new WindowPicker()
  const profile = host.get?.('profileContext') as { dir?: string } | undefined
  const access = new WindowsAccess(profile?.dir, (env || settings.windowsApps !== undefined) ? windowsApps : undefined)
  const tabs = new TabPicker()
  const desk = new Workbench()
  const offered = new WeakMap<Agent, Map<string, Set<string>>>()
  const capability: Capabilities = {
    browser: !!executable(), tabs: browserTabs, windows: !!compiler(), apps: windowsApps,
    pages: pages.map(page => page.title), local: localModels,
  }
  const primary = (agent?: Agent) => agent && !agent.session.header.parentSession && !agent.session.header.origin
  const get = (id: string) => host.agents.get(SessionId(id))
  let speech: SpeechController | undefined
  host.inject(['speechController'], ctx => {
    const controller = ctx.speechController
    speech = controller
    ctx.effect(() => () => { if (speech === controller) speech = undefined })
  })
  function recognizer() {
    try {
      const catalog = speech?.catalog()
      const selected = catalog?.providers.find(p => p.id === catalog.selection.providerId)
      if (selected?.preparation.phase === 'ready') {
        return { id: selected.id, name: selected.name, cloud: selected.location === 'cloud' }
      }
    } catch { /* Speech is optional and must never gate text. */ }
  }

  // Only the owner RPC plane can create or approve work. The slash command exposes no labels or model output.
  command(({ agent }) => {
    if (!agent || !primary(agent)) return { kind: 'success', text: '请在项目主会话中打开 Skydive。' }
    const view = desk.status(agent)
    return { kind: 'success', text: [
      'Skydive · ' + (view.busyElsewhere ? '其他主会话使用中' : view.phase),
      selected(agent) ? '会话模型已选择。' : '尚未选择会话模型，可在面板改用本机模型。',
      '从灵枢功能中心打开 Skydive，选择工作区后输入指令。默认只标注。',
    ].join('\n') }
  })

  function method<K extends keyof typeof ops>(name: K, handle: (
    input: z.infer<(typeof ops)[K]>, owner: Agent, stop: AbortSignal,
  ) => unknown) {
    rpc(name, async (payload, stop) => {
      try {
        signal.throwIfAborted()
        stop.throwIfAborted()
        const checked = ops[name].safeParse(payload)
        requireThat(checked.success, '请求参数无效，请刷新面板。')
        const input = checked.data
        const owner = get(input.sessionId)
        requireThat(owner && primary(owner), '请先打开已运行的项目主会话，再使用 Skydive。')
        const result = await handle(input as z.infer<(typeof ops)[K]>, owner, stop)
        return { result }
      } catch (error) {
        return { error: asMessage(error, '本次请求未完成，请检查连接并刷新工作区。') }
      }
    })
  }
  method('status', async ({ client, since }, owner, stop) => {
    const view = await desk.watch(owner, client, since, stop)
    const grant = access.current()
    return { capabilities: { ...capability, apps: grant.apps, temporary: access.temporary, accessUntil: grant.expires,
      session: selected(owner)?.name, speech: recognizer() }, view }
  })
  method('transcribe', async ({ revision, audio, provider }, owner, stop) => {
    const valid = () => {
      const view = desk.status(owner)
      return !view.busyElsewhere && view.revision === revision && !!view.title && !active(view.phase)
    }
    const current = recognizer()
    requireThat(speech && current && current.id === provider && valid(), '语音服务或工作区已发生变化，请重新录制。')
    const transcript = await speech.transcribe({ audioBase64: audio, providerId: current.id }, stop)
    requireThat(valid() && transcript.text.trim().length > 0, '没有可用的识别结果。')
    return transcript.text.trim().slice(0, 1600)
  })
  method('models', async ({ via }, owner, stop) => {
    requireThat(localModels, '宿主未启用本机模型连接。')
    const names = await models(via, stop)
    if (!offered.has(owner)) offered.set(owner, new Map())
    offered.get(owner)!.set(via, new Set(names))
    return names
  })
  method('windows', async (_, owner, stop) => {
    requireThat(capability.windows && !desk.opened, '请先关闭当前工作区，并确认宿主是 Windows x64。')
    const grant = access.current()
    const items = await picker.list(owner, grant.apps, stop, grant.stamp)
    requireThat(grant.stamp === access.current().stamp, '应用授权已经变化，请重新选择。')
    return items
  })
  method('pair', ({ client }, owner, stop) => {
    requireThat(browserTabs && !desk.opened, '请先关闭工作区，并确认宿主允许浏览器配对。')
    return tabs.pair(owner, client, stop)
  })
  method('paired', ({ client, token }, owner) => tabs.status(owner, client, token))
  method('unpair', ({ client, token }, owner) => tabs.cancel(owner, client, token))
  method('open', ({ sessionId, client, revision, target }, owner) => {
    const grant = target.kind === 'window' ? access.current() : undefined
    if (grant) requireThat(grant.apps.length, '宿主未授权 Windows 应用。')
    const live = () => !signal.aborted && get(sessionId) === owner && !!primary(owner) &&
      (!grant || grant.stamp === access.current().stamp)
    return desk.open(owner, live, client, revision, target, async stop => {
      if (target.kind === 'tab') {
        picker.clear()
        return tabs.take(owner, client, target.token)
      }
      await tabs.clear()
      if (target.kind === 'window') return picker.select(owner, target.token, stop, grant?.stamp)
      picker.clear()
      return openBrowser(target, pages, stop)
    })
  })
  method('start', ({ client, revision, route, task, mode, auto, pace }, owner) => {
    if (route.via !== 'session') {
      requireThat(localModels && offered.get(owner)?.get(route.via)?.has(route.model), '请先刷新本机模型列表并明确选择模型。')
    }
    const binding = route.via === 'session' ? sessionBinding(owner) : localBinding(route)
    return desk.start(owner, client, revision, { task, mode, auto, pace }, binding)
  })
  method('stop', ({ pause, leave, client }, owner) => desk.stop(owner, pause, leave ? client : undefined))
  method('confirm', ({ client, revision, token }, owner) => desk.confirm(owner, client, revision, token))
  method('direct', ({ client, revision, id, value, append }, owner) =>
    desk.direct(owner, client, revision, id, value, append))
  method('undo', ({ client, revision }, owner) => desk.revert(owner, client, revision))
  method('refresh', ({ client, revision }, owner) => desk.refresh(owner, client, revision))
  method('preview', ({ version }, owner) => desk.image(owner, version))
  method('download', ({ revision }, owner, stop) => desk.download(owner, revision, stop))
  method('close', ({ revision }, owner) => desk.release(owner, revision))
  onDispose(() => Promise.all([desk.close(), picker.clear(), tabs.clear()]))
}
export default setup
