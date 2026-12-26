import { isAbsolute, join } from 'node:path'
import { lstatSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { applicationNames } from '../settings.js'

const policy = z.strictObject({
  format: z.literal('lingshu-skydive/windows-v1'), id: z.string().uuid(),
  expires: z.number().int().nonnegative(), apps: applicationNames,
})
const none = { apps: [] as string[], stamp: '', expires: 0 }

/** Only the host can issue an application grant. The web UI has no write RPC for this file. */
export class WindowsAccess {
  readonly temporary: boolean
  constructor(private readonly directory: string | undefined, private readonly fixed?: string[]) {
    this.temporary = !fixed && !!directory && isAbsolute(directory)
  }
  current() {
    if (this.fixed) return { apps: this.fixed, stamp: 'configured', expires: 0 }
    if (!this.temporary || !this.directory) return none
    try {
      const parent = join(this.directory, 'lingshu')
      if (!lstatSync(parent).isDirectory()) return none
      const file = join(parent, 'skydive-windows.json')
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.size > 4096) return none
      const data = readFileSync(file, 'utf8')
      const grant = policy.parse(JSON.parse(data))
      const now = Date.now()
      if (!grant.apps.length || grant.expires <= now || grant.expires > now + 86_400_000) return none
      return { apps: grant.apps, expires: grant.expires, stamp: data }
    } catch { return none }
  }
}
