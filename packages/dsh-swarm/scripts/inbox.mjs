/** File staging is a local CLI operation. The Web RPC surface can only read the inbox. */
import { existsSync } from 'node:fs'
import { mkdir, lstat, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export async function getInbox(name, create = true) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(name)) throw new Error('Invalid DSH profile')
  const profile = resolve(process.env.DSH_HOME || join(homedir(), '.dsh'), 'profiles', name)
  if (!existsSync(join(profile, 'package.json'))) throw new Error('Profile not installed: ' + profile)
  const dir = join(profile, 'lingshu')
  const inbox = join(dir, 'inbox')
  for (const path of [profile, dir, inbox]) {
    if (!create && !existsSync(path)) continue
    try { await mkdir(path, { mode: 0o700 }) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
    if (!(await lstat(path)).isDirectory()) throw new Error('Expected a local directory: ' + path)
  }
  return { dir, inbox }
}

export function filenameFor(pkg, hash) {
  return pkg.id + '-' + pkg.version + '-' + hash.slice(0, 12) + '.lingshu.json'
}

export async function saveCopy(parent, filename, text) {
  const path = join(parent, filename)
  try { await writeFile(path, text, { flag: 'wx', mode: 0o600 }) }
  catch (error) {
    if (error.code !== 'EEXIST' || !(await lstat(path)).isFile() || (await readFile(path, 'utf8')) !== text) throw error
  }
  return path
}
