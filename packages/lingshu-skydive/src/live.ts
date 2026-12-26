import { requireThat } from './types.js'
import type { Field, Step } from './types.js'

export const labels: Record<Field['type'], string> = {
  text: '输入', multiline: '输入', select: '选择', read: '只读', check: '切换',
  choice: '选中', button: '点击', scroll: '滚动', expand: '展开或折叠',
}
export const directions = ['向下', '向上', '到底部', '到顶部', '向右', '向左'] as const
export function textField(field: Field) { return field.type === 'text' || field.type === 'multiline' }
export function formatOperation(field: Field, step: Step) {
  return {
    name: field.name, from: field.value, to: step.value,
    ...(textField(field) ? {} : { action: labels[field.type] }),
  }
}

// Conservative deny-list for plainly consequential controls, in addition to per-action review.
// The names are UI data. A friendly label does not grant authority.
const manualOnly = /(?:支付|付款|购买|下单|结账|转账|删除|移除账户|清空|发送|发布|提交订单|确认提交|上传|下载|登录|授权|注销|退出|安装|卸载|关机|关闭窗口|最小化|最大化|^关闭$|^系统$|\b(?:pay|purchase|buy|checkout|transfer|delete|erase|send|publish|upload|download|sign in|log in|logout|authorize|install|uninstall|shutdown|close window|minimi[sz]e|maximi[sz]e)\b|^close$)/i
export function supported(field: Field) {
  return field.type !== 'read' && (textField(field) || field.type === 'scroll' || !manualOnly.test(field.name))
}
export function checkAction(field: Field, value: string) {
  requireThat(supported(field), '该控件只提供位置指引，请在应用中自行操作。')
  if (textField(field)) return
  const allowed = field.type === 'button' ? ['点击'] : field.type === 'choice' ? ['选中'] :
    field.type === 'expand' ? ['展开', '折叠'] : field.type === 'scroll' ? [...directions] :
    field.type === 'check' ? ['是', '否'] : field.choices
  requireThat(allowed?.includes(value) && field.choices?.includes(value), '这个控件不支持该操作，已阻止执行。')
}
export function changes(field: Field, value: string) {
  return field.type === 'button' || field.type === 'scroll' || field.value !== value
}
