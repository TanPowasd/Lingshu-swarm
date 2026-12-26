// Integration-only fixture. The test host owns this temporary profile and all its synthetic sources.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export async function ownerRpc(ctx, channel, sessionId) {
  const temp = dirname(process.cwd())
  assert.ok(basename(temp).startsWith('dsh-swarm-e2e-ptc-'))
  assert.equal(process.env.DSH_HOME, join(temp, '.dsh'))
  // The server socket can be open before its local entry provider is ready.
  let origin, entry
  for (let attempt = 0; attempt < 120 && !entry; attempt++) {
    if (attempt) await delay(50)
    origin = ctx.webServer.getOrigin()
    assert.equal(new URL(origin).hostname, '127.0.0.1')
    const entries = []
    ctx.emit(ctx.webServer, 'webserver/entry-url', origin + '/', entries)
    entry = entries.find(e => new URL(e.url).origin === origin)
  }
  assert.ok(entry)
  const auth = await fetch(entry.url, { redirect: 'manual' })
  const cookie = auth.headers.get('set-cookie')?.split(';')[0]
  assert.ok(cookie)
  return async (method, fields = {}, failure) => {
    const response = await fetch(origin + '/' + channel + '/' + method, {
      method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', origin, cookie },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method, payload: sessionId ? { sessionId, ...fields } : fields }),
    })
    assert.equal(response.status, 200)
    const { result } = await response.json()
    if (failure) {
      assert.equal(result.ok, false, JSON.stringify(result))
      assert.equal(result.error.code, failure)
      return
    }
    assert.equal(result.ok, true, JSON.stringify(result.error))
    return result.value
  }
}
