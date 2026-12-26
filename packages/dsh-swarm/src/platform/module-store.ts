import type { Context } from '@deepseek-ai/cordis'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, unlink, type FileHandle } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { MAX_NATIVE_BYTES, MAX_PACKAGE_BYTES, type PackageSource } from './feature.js'
import { ModuleError, decodePackage, fingerprint, moduleId, packageSchema, type ModulePackage } from './packages.js'

const registrySchema = z.strictObject({
  v: z.literal(1),
  revision: z.number().int().nonnegative(),
  preferences: z.record(moduleId, z.enum(['on', 'off', 'removed'])),
  packages: z.array(z.strictObject({ data: packageSchema, digest: z.string().regex(/^[a-f0-9]{64}$/) })).max(128),
})
export type Registry = z.infer<typeof registrySchema>
export const emptyRegistry = (): Registry => ({ v: 1, revision: 0, preferences: {}, packages: [] })
const MAX_REGISTRY_BYTES = 32 * MAX_PACKAGE_BYTES
const isMissing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

function validateRegistry(value: unknown): Registry {
  const { data, success } = registrySchema.safeParse(value)
  if (!success || !data) throw new ModuleError('CORRUPT', '模块配置格式无效。')
  const seen = new Set<string>()
  for (const row of data.packages) {
    if (fingerprint(row.data) !== row.digest || seen.has(row.data.id)
      || Buffer.byteLength(JSON.stringify(row.data)) > (row.data.kind === 'native' ? MAX_NATIVE_BYTES : MAX_PACKAGE_BYTES)) {
      throw new ModuleError('CORRUPT', '模块配置有重复项、超限或内容与指纹不一致。')
    }
    seen.add(row.data.id)
  }
  return data
}

async function requireDirectory(dir: string) {
  const stat = await lstat(dir)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new ModuleError('UNSAFE_PATH', '模块目录不能是链接。')
}

async function readRegularFile(file: string, limit: number) {
  const info = await lstat(file)
  if (!info.isFile() || info.isSymbolicLink() || info.size > limit) throw new ModuleError('BAD_FILE', '文件类型或大小无效。')
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const current = await handle.stat()
    if (!current.isFile() || current.dev !== info.dev || current.ino !== info.ino || current.size > limit) {
      throw new ModuleError('FILE_CHANGED', '文件已变更，请重新选择。')
    }
    const buffer = Buffer.alloc(current.size)
    let n = 0
    while (n < buffer.length) {
      const count = (await handle.read(buffer, n, buffer.length - n, n)).bytesRead
      if (!count) throw new ModuleError('FILE_CHANGED', '文件已变更，请重新选择。')
      n += count
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } finally { await handle.close() }
}

const lockedError = () => new ModuleError('BUSY', '另一宿主正在更新模块。请稍后重试。')

/** Reclaim only a lock with a verifiably dead owner. Unknown files and live owners are left intact. */
async function acquire(lock: string): Promise<FileHandle> {
  const exclusive = () => open(lock, 'wx', 0o600)
  try { return await exclusive() } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const record = await readRegularFile(lock, 128).catch(() => '')
  const match = /^lingshu-v1 (\d{1,10}) ([a-f0-9-]{36})$/.exec(record)
  if (!match) throw lockedError()
  const pid = Number(match[1])
  if (pid <= 0 || pid > 0x7fffffff) throw lockedError()
  try {
    process.kill(pid, 0)
    throw lockedError()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw lockedError()
  }
  // A second reclaimer must not unlink the new owner's freshly acquired lock.
  const recovery = lock + '.reclaim'
  const guard = await open(recovery, 'wx', 0o600).catch(() => { throw lockedError() })
  try {
    if (await readRegularFile(lock, 128).catch(() => '') !== record) throw lockedError()
    await unlink(lock)
    return await exclusive().catch(() => { throw lockedError() })
  } finally {
    await guard.close().catch(() => {})
    await unlink(recovery).catch(() => {})
  }
}

/** One atomic document per launcher profile. Package IDs, names and RPC values are never paths. */
export class ModuleStore {
  readonly inbox?: string
  private memory = emptyRegistry()
  constructor(readonly dir?: string, readonly profile = '临时会话') {
    if (dir) this.inbox = join(dir, 'inbox')
  }

  static fromHost(ctx: Context) {
    const profile = ctx.get('profileContext') as { dir?: string; name?: string } | undefined
    return profile?.dir && isAbsolute(profile.dir)
      ? new ModuleStore(join(profile.dir, 'lingshu'), profile.name)
      : new ModuleStore()
  }

  async load(): Promise<Registry> {
    if (!this.dir) return structuredClone(this.memory)
    try {
      await requireDirectory(this.dir)
      return validateRegistry(JSON.parse(await readRegularFile(join(this.dir, 'registry.json'), MAX_REGISTRY_BYTES)))
    } catch (error) {
      if (isMissing(error)) return emptyRegistry()
      throw error
    }
  }

  /** Prevent two windows or processes from replacing newer state with stale state. */
  async save(next: Registry, activate: () => Promise<void>) {
    const validated = validateRegistry(next)
    const json = JSON.stringify(validated)
    if (Buffer.byteLength(json) > MAX_REGISTRY_BYTES) throw new ModuleError('TOO_LARGE', '已安装的模块超过 32 MiB。请先卸载不用的模块。')
    const check = (prior: Registry) => {
      if (prior.revision + 1 !== next.revision) throw new ModuleError('CONFLICT', '配置已在其他宿主中更改，请重新加载宿主后再试。')
    }
    if (!this.dir) {
      check(this.memory)
      await activate()
      this.memory = validated
      return
    }
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await requireDirectory(this.dir)
    const lock = join(this.dir, 'registry.lock')
    const nonce = randomUUID()
    const tmp = join(this.dir, '.' + nonce + '.tmp')
    let file: FileHandle | undefined
    const locked = await acquire(lock)
    try {
      await locked.writeFile('lingshu-v1 ' + process.pid + ' ' + nonce)
      check(await this.load())
      file = await open(tmp, 'wx', 0o600)
      await file.writeFile(json)
      await file.sync()
      await file.close()
      // No feature has been touched until the lock, revision and writable snapshot are proven.
      await activate()
      await rename(tmp, join(this.dir, 'registry.json'))
      file = undefined
    } finally {
      if (file) {
        await file.close().catch(() => {})
        await unlink(tmp).catch(() => {})
      }
      await locked.close().catch(() => {})
      await unlink(lock).catch(() => {})
    }
  }

  /** Only explicitly staged native code may run. No host path is accepted over RPC. */
  async available() {
    const modules = new Map<string, ModulePackage>()
    let rejected = 0
    const dir = this.inbox
    if (dir && this.dir) {
      try {
        await requireDirectory(this.dir)
        await requireDirectory(dir)
        const files = (await readdir(dir)).filter(name => name.endsWith('.lingshu.json')).sort()
        rejected += Math.max(0, files.length - 64)
        for (const name of files.slice(0, 64)) {
          try {
            const data = decodePackage(await readRegularFile(join(dir, name), MAX_NATIVE_BYTES))
            modules.set(fingerprint(data), data)
          } catch { rejected++ }
        }
      } catch (error) { if (!isMissing(error)) rejected++ }
    }
    return { modules, rejected }
  }

  async resolve(source: PackageSource) {
    if ('file' in source) {
      const data = decodePackage(source.file)
      if (data.kind === 'portable') return data
      if (!(await this.available()).modules.has(fingerprint(data))) {
        throw new ModuleError('STAGE_REQUIRED', '原生模块须先放入当前配置的 inbox 文件夹，再从「本机模块」选择。')
      }
      return data
    }
    const item = (await this.available()).modules.get(source.local)
    if (!item) throw new ModuleError('NOT_FOUND', '模块文件已更改或移除，请刷新后重新选择。')
    return item
  }
}
