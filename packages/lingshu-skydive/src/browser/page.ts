import type { Field, Observation, Step } from '../types.js'

export type PageSource = { kind: 'report' } | { kind: 'document'; text: string } | { kind: 'form'; html: string }

// Serialized as one fixed function for our own blank page. Keep it self-contained.
// Inputs, including model output, are always CDP value arguments, never executable source.
export function createPage(source: PageSource, key: string, maxFields: number, maxDocument: number) {
  const meta = document.createElement('meta')
  meta.httpEquiv = 'Content-Security-Policy'
  meta.content = "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"
  document.head.append(meta)
  document.documentElement.lang = 'zh-CN'
  document.title = source.kind === 'report' ? '项目周报' : source.kind === 'document' ? '文稿' : '表单副本'
  document.head.insertAdjacentHTML('beforeend', '<meta charset="utf-8">')
  const style = document.createElement('style')
  style.textContent = `
    *{box-sizing:border-box} body{margin:0;background:#f1f4f8;color:#192a41;font:20px/1.5 "Segoe UI","Microsoft YaHei",sans-serif}
    main{max-width:1180px;margin:0 auto;padding:32px 38px}header{display:flex;align-items:center;justify-content:space-between;margin:0 0 22px}
    header span{font-size:16px;letter-spacing:2px;color:#52657c}strong{font-size:24px}
    section{display:grid;grid-template-columns:1fr 1fr;gap:20px}label,figure{display:grid;gap:10px;align-content:start;
      background:#fff;padding:18px 24px;border:1px solid #dee6ee;border-radius:16px;min-width:0;overflow-wrap:anywhere}
    label{font-size:17px;color:#52657c;position:relative}label.large{grid-column:1/-1}
    input,select,textarea,label output{font-weight:500;line-height:1.5;font-family:inherit;font-size:21px;color:#152a44;
      width:100%;min-width:0;display:block;border:0;background:transparent;padding:0;resize:none;white-space:pre-wrap}
    input[type=checkbox]{accent-color:#10776b;width:27px;height:27px;margin:2px 0}
    textarea{height:340px;line-height:1.6}label.mark{outline:4px solid #008e80;outline-offset:2px}
    label.mark:after{content:attr(data-point);display:block;position:absolute;top:10px;right:14px;color:white;background:#00776a;
      border-radius:20px;font-size:16px;text-align:center;min-width:22px;padding:1px 8px}
    figure{grid-column:1/-1;margin:0}figcaption{font-size:22px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    svg{width:100%;height:205px}svg text{font:16px "Segoe UI","Microsoft YaHei",sans-serif;fill:#596d84}
    @media(max-width:620px){section{grid-template-columns:1fr}main{padding:24px 12px}}
    @media print{body{background:white}label,figure{break-inside:avoid}}
  `
  document.head.append(style)
  const main = document.createElement('main')
  const header = document.createElement('header')
  const title = document.createElement('strong')
  title.textContent = document.title
  const tag = document.createElement('span')
  tag.textContent = 'LINGSHU   /   DRAFT'
  header.append(title, tag)
  const area = document.createElement('section')
  main.append(header, area)
  document.body.append(main)
  const refs: { field: Field; label: HTMLLabelElement; el: HTMLSelectElement | HTMLInputElement | HTMLTextAreaElement }[] = []
  function add(name: string, type: Field['type'], value: string, limit?: number, choices?: string[]) {
    const id = refs.length + 1
    const label = document.createElement('label')
    const el = type === 'multiline' ? document.createElement('textarea') :
      type === 'select' ? document.createElement('select') : document.createElement('input')
    if (el instanceof HTMLSelectElement) {
      for (const item of choices ?? []) el.add(new Option(item, item))
    }
    if (el instanceof HTMLInputElement && type === 'check') {
      el.type = 'checkbox'
      el.checked = value === '是'
    } else el.value = value
    if (type === 'multiline') label.className = 'large'
    label.append(name, el)
    area.append(label)
    refs.push({ field: { id, name, type, value, ...(limit ? { limit } : {}), ...(choices ? { choices } : {}) }, label, el })
  }
  if (source.kind === 'report') {
    add('周报标题', 'text', '本周交付进度', 80)
    add('图表类型', 'select', '折线图', undefined, ['折线图', '柱状图', '面积图'])
    add('数据标签', 'check', '否', undefined, ['是', '否'])
    add('图表颜色', 'select', '青绿', undefined, ['青绿', '靛蓝', '琥珀'])
  } else if (source.kind === 'document') {
    add('正文', 'multiline', source.text, maxDocument)
  } else {
    // A template is inert. Rebuild the field list without adopting a single node or attribute.
    const raw = document.createElement('template')
    raw.innerHTML = source.html
    const sensitive = /password|passcode|passwd|token|credit|card.?number|cvv|secret|one.?time|^otp|api.?key|cc-|验证码|密钥|口令|密码|银行卡|身份证/i
    const compact = (value?: string | null) => value?.trim().replace(/\s+/g, ' ') ?? ''
    const labels = new Map(Array.from(raw.content.querySelectorAll<HTMLLabelElement>('label[for]')).map(l => [l.htmlFor, compact(l.textContent)]))
    let budget = 7500
    for (const el of raw.content.querySelectorAll('input,textarea,select')) {
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) continue
      if (refs.length >= maxFields || el.closest('[hidden], [disabled], [inert], [aria-hidden=true], [readonly]')) continue
      if (el instanceof HTMLInputElement && !['text', 'search', 'checkbox'].includes(el.type)) continue
      const name = compact(el.getAttribute('aria-label')) || labels.get(el.id) ||
        compact(el.closest('label')?.firstChild?.textContent) || compact(el.getAttribute('placeholder')) || el.name || el.id
      if (!name || name.length > 80 || [name, el.id, el.name, el.autocomplete].some(s => sensitive.test(s))) continue
      const text = el.value
      if (text.length > 1200 || (budget -= text.length + name.length) < 0) continue
      if (el instanceof HTMLSelectElement) {
        const choices = Array.from(el.options).filter(o => !o.disabled && !o.closest('optgroup[disabled]')).map(o => o.text)
        if (el.multiple || !choices.length || choices.length > 20 || choices.some(o => o.length > 80)
          || new Set(choices).size !== choices.length || (budget -= choices.join('').length) < 0) continue
        add(name, 'select', choices.includes(el.selectedOptions[0]?.text) ? el.selectedOptions[0].text : choices[0], undefined, choices)
      } else if (el.type === 'checkbox') add(name, 'check', (el as HTMLInputElement).checked ? '是' : '否', undefined, ['是', '否'])
      else if (el.maxLength !== 0) add(name, el instanceof HTMLTextAreaElement ? 'multiline' : 'text', text,
        el.maxLength > 0 ? Math.min(1200, el.maxLength) : 1200)
    }
    raw.innerHTML = ''
  }
  function read(): Observation {
    return { key, fields: refs.map(({ el, field }) => ({ ...field, value:
      el.type === 'checkbox' ? ((el as HTMLInputElement).checked ? '是' : '否') : el.value })) }
  }
  function render() {
    if (source.kind !== 'report') return
    const [subject, style, labels, palette] = read().fields.map(field => field.value)
    const color = palette === '青绿' ? '#09887d' : palette === '靛蓝' ? '#4855c5' : '#c47613'
    const chart = document.createElement('figure')
    const caption = document.createElement('figcaption')
    caption.textContent = subject
    chart.append(caption)
    const data = [18, 27, 23, 42, 51, 47, 62]
    const points = data.map((v, i) => [60 + i * 118, 171 - v * 2.1])
    const path = points.map(p => p.join(',')).join(' ')
    const bars = style === '柱状图'
    let svg = '<svg viewBox="0 0 830 210" xmlns="http://www.w3.org/2000/svg">'
    for (const y of [31, 101, 171]) svg += '<path d="M10 ' + y + ' h810" stroke="#e2e9f0" fill="none"/>'
    if (style === '面积图') svg += '<polygon points="60,171 ' + path + ' 768,171" fill="' + color + '" opacity=".14"/>'
    if (!bars) svg += '<polyline points="' + path + '" stroke="' + color + '" stroke-width="4" fill="none"/>'
    points.forEach(([x, y], i) => {
      svg += bars ? '<rect x="' + (x - 24) + '" y="' + y + '" width="48" height="' + (171 - y) + '" rx="5" fill="' + color + '"/>'
        : '<circle cx="' + x + '" cy="' + y + '" r="6" fill="' + color + '"/>'
      svg += '<text text-anchor="middle" x="' + x + '" y="200">周' + '一二三四五六日'[i] + '</text>'
      if (labels === '是') svg += '<text text-anchor="middle" x="' + x + '" y="' + (y - 13) + '">' + data[i] + '</text>'
    })
    chart.insertAdjacentHTML('beforeend', svg + '</svg>')
    area.querySelector('figure')?.remove()
    area.append(chart)
  }
  render()
  return {
    read,
    write({ before, step }: { before: Observation; step: Step }) {
      const now = read()
      const ref = refs[step.id - 1]
      if (!ref || now.key !== before.key || now.fields.some((f, i) =>
        f.id !== before.fields[i]?.id || f.value !== before.fields[i]?.value)) return null
      if (ref.el.type === 'checkbox') (ref.el as HTMLInputElement).checked = step.value === '是'
      else ref.el.value = step.value
      render()
      return read()
    },
    mark(ids: number[]) {
      for (const { field, label } of refs) {
        const position = ids.indexOf(field.id)
        label.classList.toggle('mark', position >= 0)
        label.dataset.point = position < 0 ? '' : String(position + 1)
      }
      refs[ids[0] - 1]?.label.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    },
    download() {
      const values = read().fields
      if (source.kind === 'document') return { name: 'skydive.txt', text: values[0].value }
      if (source.kind === 'form') return { name: 'skydive.json',
        text: JSON.stringify(values.map(({ name, value }) => ({ name, value })), null, 2) }
      const copy = document.documentElement.cloneNode(true) as HTMLElement
      copy.querySelectorAll('label').forEach((label, index) => {
        label.classList.remove('mark')
        label.removeAttribute('data-point')
        const output = document.createElement('output')
        output.textContent = values[index].value
        label.querySelector('input,select,textarea')?.replaceWith(output)
      })
      return { name: 'skydive-report.html', text: '<!doctype html>\n' + copy.outerHTML }
    },
  }
}
