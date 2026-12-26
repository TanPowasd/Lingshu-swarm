// Permissions are granted by a toolbar action. No content script runs on page load.
let session
let connecting = false

function endpoint(port) { return 'http://127.0.0.1:' + port + '/skydive/' }
async function post(port, credential, path, data, signal) {
  const reply = await fetch(endpoint(port) + path, {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(14000)]) : AbortSignal.timeout(4000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + credential },
    body: JSON.stringify(data),
  })
  if (reply.status === 409) return null // Expired / cancelled. Never retry an offered operation.
  if (!reply.ok) throw new Error()
  return reply.json()
}
async function badge(tabId, text) {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#08756b' })
    await chrome.action.setBadgeText({ tabId, text })
  } catch { /* Tab already closed. */ }
}
async function end(current, notify = true) {
  if (!current || session !== current) return
  session = undefined
  current.abort.abort()
  void badge(current.tabId, '')
  if (current.document) void chrome.scripting.executeScript({
    target: { tabId: current.tabId, documentIds: [current.document] }, world: 'ISOLATED',
    func: () => { delete globalThis.lingshuSkydive11 },
  }).catch(() => {})
  if (notify) await post(current.port, current.credential, 'leave', {}).catch(() => {})
}
async function prepare(current) {
  const [doc] = await chrome.scripting.executeScript({
    target: { tabId: current.tabId }, world: 'ISOLATED', files: ['controls.js'],
  })
  if (!doc?.documentId || doc.result !== current.origin) throw new Error()
  current.document = doc.documentId
}
async function connect(code) {
  const parsed = /^SKY1\.(\d{1,5})\.([a-zA-Z0-9_-]{32})$/.exec(code || '')
  if (!parsed || Number(parsed[1]) < 1024 || Number(parsed[1]) > 65535) return '连接码格式错误。'
  if (session || connecting) return '请先断开当前标签页。'
  connecting = true
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id || !tab.url || tab.incognito || !/^https?:\/\//i.test(tab.url)) return '请在普通 HTTP 或 HTTPS 网页中打开本扩展。'
    const url = new URL(tab.url)
    if (url.username || url.password || url.origin === 'http://127.0.0.1:' + parsed[1]) return '此页面不能连接。'
    const current = {
      tabId: tab.id, origin: url.origin, port: Number(parsed[1]), document: null,
      abort: new AbortController(), generation: 1,
    }
    await prepare(current)
    const link = await post(current.port, parsed[2], 'link', {
      version: 1, origin: current.origin, title: (tab.title || '').slice(0, 96),
    })
    if (!/^[\w-]{32}$/.test(link?.credential || '')) throw new Error()
    current.credential = link.credential
    session = current
    void badge(current.tabId, 'ON')
    void run(current)
  } catch { return '连接失败。请检查连接码、页面授权和本机灵枢面板。' }
  finally { connecting = false }
}

async function perform(current, request) {
  let sent = false
  try {
    const before = current.generation
    const tab = await chrome.tabs.get(current.tabId)
    if (tab.active) return { error: 'active' }
    if (!tab.url || new URL(tab.url).origin !== current.origin || tab.discarded || tab.frozen) return { error: 'gone' }
    if (tab.status === 'loading') return { error: 'changed' }
    const task = await post(current.port, current.credential, 'claim', { request }, current.abort.signal)
    if (!task) return null
    if (!['read', 'write'].includes(task.op)) return { error: 'unsupported' }
    if (!current.document) {
      if (task.op !== 'read') return { error: 'changed' }
      await prepare(current)
    }
    if (current.generation !== before || current !== session) return { error: 'changed' }
    if (task.op === 'write') {
      const prefix = before + ':'
      if (typeof task.expected !== 'string' || !task.expected.startsWith(prefix)) return { error: 'changed' }
      task.expected = task.expected.slice(prefix.length)
    }
    const last = await chrome.tabs.get(current.tabId)
    if (last.active || current.generation !== before || session !== current) return { error: 'active' }
    sent = task.op === 'write'
    let [reply] = await chrome.scripting.executeScript({
      target: { tabId: current.tabId, documentIds: [current.document] },
      world: 'ISOLATED', args: [task, current.origin],
      func: (command, allowed) => globalThis.lingshuSkydive11?.dispatch(command, allowed),
    })
    if (sent && reply?.result?.receipt) {
      const receipt = reply.result.receipt
      await new Promise(resolve => setTimeout(resolve, 36))
      if (session !== current || before !== current.generation || !current.document) return { error: 'unknown' }
      ;[reply] = await chrome.scripting.executeScript({
        target: { tabId: current.tabId, documentIds: [current.document] }, world: 'ISOLATED',
        args: [receipt], func: code => globalThis.lingshuSkydive11?.readback(code),
      })
    }
    if (!reply?.result) return { error: sent ? 'unknown' : 'gone' }
    if (reply.result.error) return { error: reply.result.error }
    if (session !== current || current.generation !== before || !reply.result.key) return { error: sent ? 'unknown' : 'changed' }
    return { result: { ...reply.result, key: before + ':' + reply.result.key } }
  } catch { return { error: sent ? 'unknown' : 'gone' } }
}

async function run(current) {
  try {
    while (session === current) {
      // The long poll only discloses a one-use request ID. Reads and actions have separate claims.
      const { request } = await post(current.port, current.credential, 'poll', {}, current.abort.signal)
      if (!request) continue
      const response = await perform(current, request)
      if (!response || session !== current) continue
      await post(current.port, current.credential, 'reply', { request, ...response }, current.abort.signal)
      if (response.error === 'gone') break
    }
  } catch { /* Loss of the authenticated transport revokes the link. */ }
  finally { await end(current, false) }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return false
  void (async () => {
    let notice
    if (message.op === 'connect') notice = await connect(message.code)
    if (message.op === 'leave') await end(session)
    respond({ site: session?.origin, notice })
  })()
  return true
})
chrome.tabs.onActivated.addListener(({ tabId }) => {
  if (session?.tabId === tabId) session.generation++
})
chrome.tabs.onUpdated.addListener((tabId, delta) => {
  const current = session
  if (!current || current.tabId !== tabId) return
  if (delta.url && new URL(delta.url).origin !== current.origin) { void end(current); return }
  if (delta.status === 'loading' || delta.discarded) {
    current.document = null
    current.generation++
  }
})
chrome.tabs.onRemoved.addListener(tabId => { if (session?.tabId === tabId) void end(session) })
chrome.tabs.onReplaced.addListener((_, tabId) => { if (session?.tabId === tabId) void end(session) })
