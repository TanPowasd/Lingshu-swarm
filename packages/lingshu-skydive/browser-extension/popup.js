const $ = id => document.getElementById(id)
async function update(op, code) {
  $('message').textContent = ''
  $('link').disabled = $('leave').disabled = true
  try {
    const reply = await chrome.runtime.sendMessage({ op, code })
    if (!reply) throw new Error()
    $('pair').hidden = !!reply.site
    $('active').hidden = !reply.site
    $('site').textContent = reply.site || ''
    $('message').textContent = reply.notice || ''
    if (reply.site) $('code').value = ''
  } catch {
    $('message').textContent = '无法连接扩展服务。请重新打开面板。'
  } finally { $('link').disabled = $('leave').disabled = false }
}
$('pair').addEventListener('submit', event => {
  event.preventDefault()
  void update('connect', $('code').value.trim())
})
$('leave').addEventListener('click', () => update('leave'))
void update('status')
