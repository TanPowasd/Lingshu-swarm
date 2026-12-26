// This file executes in the isolated world of the explicitly selected top-level document.
// No page listener, script string, selector supplied by the model, clipboard, focus or keyboard API.
(() => {
  const origin = location.origin
  if (window !== top || !/^https?:\/\//.test(origin)) return ''
  if (globalThis.lingshuSkydive11) return origin

  const ids = new WeakMap()
  let counter = 0
  let signature = ''
  let key = ''
  let pending
  const fresh = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).map(n => n.toString(16).padStart(8, '0')).join('')
  const compact = text => String(text || '').trim().replace(/\s+/g, ' ').slice(0, 100)
  const sensitive = /password|passcode|passwd|secret|token|credit.?card|card.?number|one.?time|otp\b|api.?key|security.?code|card.?code|cvv|cc-|密码|口令|密钥|验证码|银行卡|身份证|支付密码/i
  const eligible = 'input,textarea,button,a[href],select,summary,[contenteditable],[role="button"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"],[role="option"],[role="link"]'
  function visible(el) {
    if (!el.isConnected || el.closest('[hidden],[inert],[aria-hidden=true],[aria-disabled=true],:disabled,dialog:not([open])')) return
    const rect = el.getBoundingClientRect()
    const l = Math.max(0, rect.left), t = Math.max(0, rect.top)
    const r = Math.min(innerWidth, rect.right), b = Math.min(innerHeight, rect.bottom)
    if (r - l < 3 || b - t < 3) return
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.opacity === '0' || style.visibility !== 'visible' || style.pointerEvents === 'none') return
    const hit = el.getRootNode().elementFromPoint((l + r) / 2, (t + b) / 2)
    if (!hit || (hit !== el && !el.contains(hit))) return
    if (el.getRootNode() !== document) {
      const host = el.getRootNode().host
      const outer = document.elementFromPoint((l+r) / 2, (t+b) / 2)
      if (!host || !outer || outer !== host && !host.contains(outer)) return
    }
    return [l / innerWidth, t / innerHeight, (r - l) / innerWidth, (b - t) / innerHeight].map(v => Math.round(v * 1000) / 1000)
  }
  function label(el, includeText) {
    const refs = (el.getAttribute('aria-labelledby') || '').split(/\s+/).slice(0, 4)
    return compact(el.getAttribute('aria-label') ||
      refs.map(id => id ? el.getRootNode().getElementById(id)?.textContent : '').join(' ').trim() ||
      el.labels?.[0]?.innerText || el.title || el.placeholder ||
      (includeText ? el.innerText || el.value : '') || el.name || el.id)
  }
  function destination(el) {
    const link = el.closest('a[href]')
    const form = el.form
    const submit = !!form && ['image', 'submit'].includes(el.type)
    const path = link?.href || (submit ? el.getAttribute('formaction') || form.action : '')
    const target = (link?.target || (submit ? el.formTarget || form.target : '') ||
      (path && document.querySelector('base[target]')?.target) || '').toLowerCase()
    let url
    try { url = path && new URL(path, document.baseURI) } catch { return null }
    if (link?.hasAttribute('download') || link?.hasAttribute('ping') || (target && target !== '_self') ||
        url && (url.origin !== origin || !['http:', 'https:'].includes(url.protocol) || url.username || url.password)) return null
    if (submit && form.querySelector('input[type=password],input[type=file],input[autocomplete^="cc-"]')) return null
    return url?.href || ''
  }
  function position(el) {
    return '纵向 ' + Math.round(el.scrollTop) + ' / ' + Math.max(0, el.scrollHeight - el.clientHeight) +
      ' · 横向 ' + Math.round(el.scrollLeft) + ' / ' + Math.max(0, el.scrollWidth - el.clientWidth)
  }
  function current(el, type) {
    if (type === 'scroll') return position(el)
    if (type === 'text' || type === 'multiline') return el.isContentEditable ? el.innerText : el.value
    if (type === 'select') return el.selectedOptions[0]?.text || ''
    if (type === 'check') return (el instanceof HTMLInputElement ? el.checked : el.getAttribute('aria-checked') === 'true') ? '是' : '否'
    if (type === 'choice') return (el instanceof HTMLInputElement ? el.checked :
      el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true') ? '选中' : '未选中'
    if (type === 'expand') return (el.tagName === 'SUMMARY' ? el.parentElement.open :
      el.getAttribute('aria-expanded') === 'true') ? '展开' : '折叠'
    return ''
  }
  function scan() {
    const fields = [], targets = [], bindings = []
    let budget = 7000
    function add(el, name, type, rect, choices, limit, destination = '') {
      if (fields.length >= 48 || !name || !rect) return
      const value = current(el, type)
      if (typeof value !== 'string' || value.length > (limit || 2400)) return
      const cost = name.length + value.length + (choices || []).join('').length
      if (cost > budget) return
      budget -= cost
      if (!ids.has(el)) ids.set(el, ++counter)
      targets.push(el)
      const form = el.form
      bindings.push([ids.get(el), destination, el.type || '', el.name || '', el.id, el.getAttribute('role'),
        el.closest('a[href]')?.href, form?.action, form?.method, el.formAction, el.formTarget,
        el instanceof HTMLSelectElement ? Array.from(el.options, o => o.value) : undefined])
      fields.push({ id: fields.length + 1, name, type, rect, value, ...(choices ? { choices } : {}), ...(limit ? { limit } : {}) })
    }
    function scroll(el, main) {
      if (!el || el.clientHeight < 24 || el.clientWidth < 24) return
      const dy = el.scrollHeight - el.clientHeight, dx = el.scrollWidth - el.clientWidth
      if (dy < 3 && dx < 3) return
      const style = getComputedStyle(el)
      const choices = []
      if (dy >= 3 && (main || /^(auto|scroll|overlay)$/.test(style.overflowY))) choices.push('向下','向上','到底部','到顶部')
      if (dx >= 3 && (main || /^(auto|scroll|overlay)$/.test(style.overflowX))) choices.push('向右','向左')
      if (!choices.length) return
      const name = main ? '整个网页' : label(el, false)
      if (!main && sensitive.test(name)) return
      add(el, (name || '内容区域') + ' · 滚动', 'scroll', main ? [0,0,1,1] : visible(el), choices)
    }
    scroll(document.scrollingElement, true)
    const roots = [document]
    let remaining = 6000
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
      let el
      while ((el = walker.nextNode()) && --remaining >= 0 && fields.length < 48) {
        if (!(el instanceof HTMLElement)) continue
        if (el.shadowRoot && roots.length < 24) roots.push(el.shadowRoot)
        if (el !== document.body && el !== document.documentElement && !el.isContentEditable &&
            (el.childElementCount || el.tagName === 'TEXTAREA')) scroll(el, false)
        if (!el.matches(eligible)) continue
        const rect = visible(el)
        if (!rect) continue
        const input = el instanceof HTMLInputElement
        const button = el.tagName === 'BUTTON' || input && ['submit','button'].includes(el.type)
        const role = el.getAttribute('role')
        if (input && !['submit', 'button', 'text', 'search', 'checkbox', 'radio', 'url'].includes(el.type)) continue
        const text = input && !button && !['checkbox','radio'].includes(el.type) || el.tagName === 'TEXTAREA' || el.isContentEditable
        const name = label(el, !text && !input || button)
        if ([name, el.name, el.id, el.autocomplete, el.placeholder, el.getAttribute('aria-label')].some(v => sensitive.test(v || ''))) continue
        if (el.closest('form')?.querySelector('input[type=password]')) continue
        if (text) {
          if (el.readOnly || el.maxLength === 0 || el.getAttribute('aria-readonly') === 'true' || el.getAttribute('contenteditable') === 'false') continue
          if (el.isContentEditable && (el.parentElement?.isContentEditable || el.querySelector(':scope > :not(br)'))) continue
          add(el, name || (el.type === 'search' ? '搜索框' : '文本框 ' + (fields.length + 1)),
            input ? 'text' : 'multiline', rect, undefined, Math.min(el.maxLength > 0 ? el.maxLength : 2400, 2400))
        } else if (el instanceof HTMLSelectElement) {
          const choices = Array.from(el.options).filter(o => !o.disabled && !o.closest('optgroup[disabled]')).map(o => o.text)
          if (!el.multiple && choices.length && choices.length <= 48 && choices.every(c => c.length <= 120) &&
              new Set(choices).size === choices.length) add(el, name, 'select', rect, choices)
        } else if (el.type === 'checkbox' || ['checkbox','switch'].includes(role)) {
          if (!el.indeterminate && el.getAttribute('aria-checked') !== 'mixed') add(el, name, 'check', rect, ['是', '否'])
        } else if (el.type === 'radio' || ['radio','tab','option'].includes(role)) {
          add(el, name, 'choice', rect, ['选中'])
        } else if (el.tagName === 'SUMMARY' || el.hasAttribute('aria-expanded')) {
          add(el, name, 'expand', rect, ['展开','折叠'])
        } else {
          const path = destination(el)
          if (path !== null) add(el, name, 'button', rect, ['点击'], undefined, path)
        }
      }
      if (remaining <= 0 || fields.length >= 48) break
    }
    const next = JSON.stringify([location.href, bindings, fields])
    if (next !== signature) { key = fresh(); signature = next }
    return { key, fields, targets }
  }

  function input(el, value) {
    const options = { bubbles: true, composed: true, data: value, inputType: 'insertReplacementText' }
    if (!el.dispatchEvent(new InputEvent('beforeinput', { ...options, cancelable: true }))) return false
    if (!el.isConnected || document.hasFocus() || !document.hidden || el.disabled || el.readOnly ||
        el instanceof HTMLInputElement && !['search','text','url'].includes(el.type)) return false
    if (el.isContentEditable) el.textContent = value
    else {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    }
    el.dispatchEvent(new InputEvent('input', options))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }
  function move(el, direction) {
    const x = el.scrollLeft, y = el.scrollTop
    const page = Math.max(32, Math.round(el.clientHeight * 0.82))
    const width = Math.max(32, Math.round(el.clientWidth * 0.82))
    const target = {
      向下: [x, y + page], 向上: [x, y - page], 到顶部: [x, 0], 到底部: [x, el.scrollHeight],
      向右: [x + width, y], 向左: [x - width, y],
    }[direction]
    if (!target) return false
    el.scrollTo({ left: target[0], top: target[1], behavior: 'instant' })
    return direction === '向左' ? el.scrollLeft < x : direction === '向右' ? el.scrollLeft > x :
      direction === '向下' || direction === '到底部' ? el.scrollTop > y : el.scrollTop < y
  }
  function dispatch(job, allowed) {
    const background = () => document.visibilityState === 'hidden' && !document.hasFocus() && location.origin === allowed && origin === allowed
    if (!background()) return { error: 'active' }
    const { fields, key: before, targets } = scan()
    if (!fields.length) return { error: 'unsupported' }
    if (job.op === 'read') return { key: before, fields }
    if (job.op !== 'write' || before !== job.expected || !Number.isInteger(job.id) || typeof job.value !== 'string') return { error: 'changed' }
    const field = fields[job.id - 1]
    const el = targets[job.id - 1]
    const value = job.value
    if (!el || !field || !el.isConnected || field.id !== job.id || field.type === 'read' ||
        field.choices && !field.choices.includes(value) || value.length > (field.limit || 2400)) return { error: 'blocked' }
    if (!Number.isFinite(job.until) || Date.now() >= job.until || !background()) return { error: 'changed' }
    if (field.type !== 'button' && field.value === value) return { error: 'changed' }
    try {
      if (field.type === 'scroll') {
        if (!move(el, value)) return { error: 'unsupported' }
      } else if (field.type === 'text' || field.type === 'multiline') {
        if (!input(el, value)) return { error: 'unknown' }
      } else if (field.type === 'select') {
        const option = Array.from(el.options).find(o => o.text === value && !o.disabled && !o.closest('optgroup[disabled]'))
        if (!option) return { error: 'changed' }
        el.selectedIndex = option.index
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
      } else if (['button','check','choice','expand'].includes(field.type)) {
        if (destination(el) === null) return { error: 'blocked' }
        HTMLElement.prototype.click.call(el)
      } else return { error: 'blocked' }
      if (!background()) return { error: 'unknown' }
      if (!['button','scroll'].includes(field.type) && (!el.isConnected || current(el, field.type) !== value)) return { error: 'unknown' }
      // The service worker performs a separate read after application event handlers have run.
      pending = { field, value, el, key: fresh() }
      return { receipt: pending.key }
    } catch { return { error: 'unknown' } }
  }
  function readback(receipt) {
    const applied = pending
    pending = undefined
    if (!applied || applied.key !== receipt || location.origin !== origin ||
        document.visibilityState !== 'hidden' || document.hasFocus()) return { error: 'unknown' }
    const { field, el, value } = applied
    if (field.type !== 'button') {
      if (!el.isConnected || el instanceof HTMLInputElement && el.type === 'password') return { error: 'unknown' }
      const result = current(el, field.type)
      if (field.type === 'scroll' ? result === field.value : result !== value) return { error: 'unknown' }
    }
    const after = scan()
    if (!after.fields.length) return { error: 'unknown' }
    return { key: after.key, fields: after.fields, effect: field.type === 'button' ? 'dispatched' : 'verified' }
  }
  globalThis.lingshuSkydive11 = Object.freeze({ dispatch, readback })
  return origin
})()
