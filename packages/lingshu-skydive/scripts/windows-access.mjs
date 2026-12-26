#!/usr/bin/env node
// Host-only, finite grants. Never invoked automatically by a module or the web client.
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  profile: { type: 'string', default: 'web' }, home: { type: 'string' },
  allow: { type: 'string' }, minutes: { type: 'string', default: '60' },
  revoke: { type: 'boolean' }, list: { type: 'boolean' },
} })
const minutes = Number(values.minutes)
if (!/^[a-zA-Z0-9_-]{1,80}$/.test(values.profile) || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440 ||
    [values.allow, values.revoke, values.list].filter(Boolean).length !== 1) {
  throw new Error('node skydive-windows.mjs [--profile web] [--home DSH_HOME] (--allow notepad,excel [--minutes 60] | --revoke | --list)')
}
const home = resolve(values.home || process.env.DSH_HOME || join(homedir(), '.dsh'))
const dir = join(home, 'profiles', values.profile)
const parent = join(dir, 'lingshu')
const file = join(parent, 'skydive-windows.json')
if (!(await lstat(dir)).isDirectory() || !(await lstat(join(dir, 'package.json'))).isFile()) throw new Error('DSH 配置目录无效。')
if (values.list) {
  try {
    const row = await lstat(file)
    if (!row.isFile() || row.size > 4096) throw new Error('授权文件无效。')
    const current = JSON.parse(await readFile(file, 'utf8'))
    console.log(current.expires > Date.now() ? current.apps.join('、') + ' · ' + new Date(current.expires).toLocaleString() : '无有效临时授权。')
  } catch (error) { if (error.code !== 'ENOENT') throw error; console.log('无有效临时授权。') }
} else {
  const apps = values.revoke ? [] : [...new Set(values.allow.split(',').map(v => v.trim().replace(/\.exe$/i, '')))]
  if (apps.length > 24 || apps.some(app => !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,70}$/u.test(app)))
    throw new Error('请使用逗号分隔的进程名，不支持路径和通配符。')
  await mkdir(parent, { recursive: true, mode: 0o700 })
  if (!(await lstat(parent)).isDirectory()) throw new Error('授权目录无效。')
  const expires = values.revoke ? 0 : Date.now() + minutes * 60_000
  const temp = join(parent, 'skydive-' + randomUUID() + '.tmp')
  const data = JSON.stringify({ format: 'lingshu-skydive/windows-v1', id: randomUUID(), expires, apps })
  if (Buffer.byteLength(data) > 4096) throw new Error('授权记录过大。')
  await writeFile(temp, data, { mode: 0o600, flag: 'wx' })
  await rename(temp, file)
  console.log(values.revoke ? '已撤销临时授权。' : '已允许 ' + apps.join('、') + '，有效期至 ' + new Date(expires).toLocaleString() + '。')
  console.log('配置文件或环境变量中显式设置的应用名单优先。')
}
