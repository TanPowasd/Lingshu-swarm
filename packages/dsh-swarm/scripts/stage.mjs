// This standalone CLI never imports or runs a module entry point.
import { parseArgs } from 'node:util'
import { join, resolve } from 'node:path'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { getInbox, saveCopy, filenameFor } from './inbox.mjs'
import { ModuleStore } from '../src/platform/module-store.ts'
import { MAX_NATIVE_BYTES, orderFeatures } from '../src/platform/feature.ts'
import { decodePackage, fingerprint, moduleId } from '../src/platform/packages.ts'

const help = [
  'node stage-modules.mjs --profile web [包名或 .lingshu.json 路径 ...]',
  'node stage-modules.mjs --profile headless --trust-and-enable <包名或路径 ...>',
  'node stage-modules.mjs --profile headless --list',
  'node stage-modules.mjs --profile headless --trust-and-replace <包路径> --previous <旧内容指纹>',
  'node stage-modules.mjs --profile headless --disable <模块标识 ...>',
  'node stage-modules.mjs --profile headless --uninstall <模块标识 ...>',
  '',
  '默认只复制到本机模块目录，省略包名时读取发行包的 modules 目录。',
  '修改安装状态前请停止对应配置。原生代码具有宿主权限，启用和替换前请核对来源。',
  '离线替换只修改下次启动的版本，原包会保留在本机目录。运行中请使用功能中心。',
].join('\n')

function checkUsers(state, ids, all) {
  const users = state.packages.filter(({ data }) => !ids.has(data.id)
    && (all || state.preferences[data.id] === 'on') && data.requires?.some(id => ids.has(id)))
  if (users.length) throw new Error('请先处理依赖这些模块的 ' + users.map(row => row.data.id).join('、'))
}

async function manage(profile, action, ids) {
  const { dir } = await getInbox(profile, false)
  const store = new ModuleStore(dir, profile)
  const state = await store.load()
  if (action === 'list') {
    if (ids.length) throw new Error(help)
    const modules = state.packages.map(({ data, digest }) => ({
      id: data.id, version: data.version, kind: data.kind, enabled: state.preferences[data.id] === 'on',
      requires: data.requires ?? [], digest,
    }))
    return console.log(JSON.stringify({ profile, revision: state.revision, modules }, null, 2))
  }
  if (!ids.length || ids.some(id => !state.packages.some(row => row.data.id === id))) {
    throw new Error('请用 --list 核对已安装的模块标识。')
  }
  const selected = new Set(ids)
  const remove = action === 'uninstall'
  checkUsers(state, selected, remove)
  if (!remove && ids.every(id => state.preferences[id] === 'off')) return
  if (remove) state.packages = state.packages.filter(row => !selected.has(row.data.id))
  for (const id of selected) {
    if (remove) delete state.preferences[id]
    else state.preferences[id] = 'off'
  }
  state.revision++
  await store.save(state, async () => {})
  console.log((remove ? '已卸载 ' : '已禁用 ') + [...selected].join('、'))
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      profile: { type: 'string', default: 'web' }, help: { type: 'boolean' },
      'trust-and-enable': { type: 'boolean' },
      'trust-and-replace': { type: 'boolean' }, previous: { type: 'string' },
      list: { type: 'boolean' }, disable: { type: 'boolean' }, uninstall: { type: 'boolean' },
    },
  })
  if (values.help) return console.log(help)
  const actions = ['list', 'disable', 'uninstall', 'trust-and-enable', 'trust-and-replace'].filter(key => values[key])
  const replace = values['trust-and-replace']
  const enable = values['trust-and-enable']
  if (actions.length > 1 || (!replace && values.previous !== undefined)
    || (replace && (positionals.length !== 1 || !/^[a-f0-9]{64}$/.test(values.previous ?? '')))) throw new Error(help)
  if (actions.length && !enable && !replace) return manage(values.profile, actions[0], positionals)
  const folder = join(import.meta.dirname, 'modules')
  if (enable && !positionals.length) throw new Error('请逐个指定已核对的包名或文件路径。\n' + help)
  const inputs = positionals.length
    ? positionals.map(name => moduleId.safeParse(name).success ? join(folder, name + '.lingshu.json') : resolve(name))
    : (await readdir(folder).catch(error => { if (error.code !== 'ENOENT') throw error; return [] }))
      .filter(file => file.endsWith('.lingshu.json')).sort().map(file => join(folder, file))
  if (!inputs.length) throw new Error('没有可用的模块包。\n' + help)
  const selected = new Map()
  for (const path of inputs) {
    const info = await lstat(path)
    if (!info.isFile() || info.size > MAX_NATIVE_BYTES) throw new Error('无效文件或超过大小限制 ' + path)
    const data = decodePackage(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path)))
    if (selected.has(data.id)) throw new Error('重复的模块标识 ' + data.id)
    const digest = fingerprint(data)
    selected.set(data.id, { data, digest })
  }
  const { dir, inbox } = await getInbox(values.profile)
  const store = new ModuleStore(dir, values.profile)
  const next = enable || replace ? await store.load() : undefined
  const copies = [...selected.values()]
  let changed = false
  if (next) {
    for (const [id, row] of selected) {
      const existing = next.packages.find(p => p.data.id === id)
      if (replace) {
        if (!existing || existing.digest !== values.previous) throw new Error('旧内容指纹不符，请重新用 --list 核对。')
        if (existing.data.kind !== row.data.kind) throw new Error('不能改变模块权限类型。')
        if (existing.digest !== row.digest) {
          if (next.preferences[id] === 'on') checkUsers(next, new Set([id]), false)
          copies.unshift(existing)
          next.packages[next.packages.indexOf(existing)] = row
          changed = true
        }
      } else {
        if (existing && existing.digest !== row.digest) throw new Error('检测到其他版本，请在功能中心更新或使用 --trust-and-replace。')
        if (!existing) next.packages.push(row)
        if (!existing || next.preferences[id] !== 'on') changed = true
        next.preferences[id] = 'on'
      }
    }
    const installed = new Set(next.packages.map(row => row.data.id))
    orderFeatures(next.packages.map(({ data }) => ({
      id: data.id, title: data.title, description: data.description, requires: data.requires, after: data.after,
    })), true)
    for (const { data } of selected.values()) {
      for (const id of data.requires ?? []) {
        if (!installed.has(id) || (next.preferences[data.id] === 'on' && next.preferences[id] !== 'on')) {
          throw new Error('请同时指定或先启用依赖 ' + id)
        }
      }
    }
  }
  for (const { data, digest } of copies) {
    const text = JSON.stringify(data) + '\n'
    decodePackage(text)
    const filename = filenameFor(data, digest)
    await saveCopy(inbox, filename, text)
    console.log(filename + '  ' + digest)
  }
  if (next && changed) {
    next.revision++
    await store.save(next, async () => {})
  }
  console.log(inbox)
  console.log(replace ? '已保留原有开关。替换将在该配置下次启动时读取。'
    : enable ? '所选版本将在该配置下次启动时启用。' : '已备好模块包。在功能中心打开「安装模块」并刷新列表。')
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })
