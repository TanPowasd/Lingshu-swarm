import { useState } from 'react'
import type { FeatureInfo } from './feature.js'
import { ModuleFacts, TrustNotice, type SubmitChange } from './Installer.js'

type Confirm = 'uninstall' | 'enable' | 'disable'
export function ModuleControls({ item, submit, busy, items, askTrust, onUpdate }: {
  item: FeatureInfo; submit: SubmitChange; busy: boolean; items: readonly FeatureInfo[]; askTrust: boolean
  onUpdate: () => void
}) {
  const [confirm, setConfirm] = useState<Confirm | undefined>(askTrust ? 'enable' : undefined)
  const [trust, setTrust] = useState(false)
  const active = item.enabled ?? item.status === 'ready'
  const native = item.origin === 'native'
  const users = items.filter(other => other.requires.includes(item.id))
  const action = async (op: Confirm) => {
    const result = await submit({ op, id: item.id, ...(op === 'enable' && native ? { trust: item.digest } : {}) },
      item.id, '「' + item.title + '」已' + ({ uninstall: '卸载', enable: '启用', disable: '禁用' })[op] + '。')
    if (result) setConfirm(undefined)
  }
  if (confirm) return <section className="sw-module-confirm" role="group" aria-label="确认模块操作">
    <strong>{confirm === 'uninstall' ? '卸载' : confirm === 'enable' ? '启用' : '禁用'}「{item.title}」？</strong>
    {confirm === 'enable' ? <>
      <TrustNotice />
      <p className="sw-center-meta">请核对即将运行的版本指纹</p>
      <code className="sw-module-hash">{item.digest}</code>
      <label className="sw-module-trust"><input type="checkbox" checked={trust} onChange={e => setTrust(e.currentTarget.checked)} />
        我信任此版本的原生代码，允许它使用宿主权限
      </label>
    </> : <>
      <p>影响当前配置的所有会话。{confirm === 'disable' ? '模块仍保留在已安装列表，可随时重启。'
        : item.origin === 'builtin' ? '从当前配置移除。可在安装页恢复，不会删除已有会话和工作树。'
          : '将删除此模块的安装副本和启用记录。原始模块包和已有会话保留。'}</p>
      {users.some(f => confirm === 'uninstall' || f.enabled) && <p className="sw-center-warning">
        需要先{confirm === 'uninstall' ? '卸载' : '禁用'}依赖它的模块
        {users.filter(f => confirm === 'uninstall' || f.enabled).map(f => '「' + f.title + '」').join('、')}
      </p>}
    </>}
    <div className="sw-center-actions">
      <button type="button" className={'sw-center-action ' + (confirm === 'uninstall' ? 'sw-module-danger' : 'sw-center-primary')}
        disabled={busy || (confirm === 'enable' && !trust)} onClick={() => void action(confirm)}>
        {busy ? '处理中…' : confirm === 'enable' ? '信任并启用' : confirm === 'disable' ? '确认禁用' : '确认卸载'}
      </button>
      <button type="button" disabled={busy} className="sw-center-back" onClick={() => { setConfirm(undefined); setTrust(false) }}>取消</button>
    </div>
  </section>
  return <div className="sw-module-controls">
    <div className="sw-center-row">
      <div className="sw-center-actions">
        {active && <button type="button" className="sw-center-action" disabled={busy}
          onClick={() => setConfirm('disable')}>禁用</button>}
        {(!active || item.status === 'failed') && <button type="button" className="sw-center-action sw-center-primary" disabled={busy}
          onClick={() => native ? setConfirm('enable') : void action('enable')}>{busy ? '处理中…' : active ? '重试启用' : '启用'}</button>}
        {item.digest && <button type="button" className="sw-center-back" disabled={busy} onClick={onUpdate}>更新模块</button>}
        <details>
          <summary>模块信息</summary>
          <ModuleFacts item={item} />
        </details>
      </div>
      <button type="button" className="sw-center-back sw-module-remove" disabled={busy}
        onClick={() => setConfirm('uninstall')}>卸载</button>
    </div>
  </div>
}
