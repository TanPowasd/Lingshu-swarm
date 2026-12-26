import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import * as ReactDOM from 'react-dom'
import type { ClientFeature, PlatformCall } from './client.js'
import type { ClientBundle, FeatureInfo } from './feature.js'

/** Only a locally staged, owner-approved native module can supply a client entry point.
 * Portable package text is never interpreted in the browser. */
export async function loadNativePanel(call: PlatformCall, item: FeatureInfo): Promise<ClientFeature> {
  if (item.origin !== 'native' || !item.digest || !item.customPanel) throw new Error('No trusted client')
  const bundle = await call<ClientBundle>('modules/client', { id: item.id, digest: item.digest })
  if (bundle.digest !== item.digest || typeof bundle.code !== 'string') throw new Error('Stale panel')
  const url = URL.createObjectURL(new Blob([bundle.code], { type: 'text/javascript' }))
  try {
    const entry = await import(/* @vite-ignore */ url)
    const panel: ClientFeature = entry.default(React, jsxRuntime, ReactDOM)
    if (typeof panel?.default !== 'function') throw new Error('Expected a React component')
    return {
      default: panel.default,
      mount(host, enabled, subscribe) {
        if (bundle.style) host.effect(() => {
          const style = document.createElement('style')
          style.dataset.lingshuModule = item.id
          style.textContent = bundle.style ?? ''
          document.head.appendChild(style)
          return () => style.remove()
        }, 'lingshu: module stylesheet')
        panel.mount?.(host, enabled, subscribe)
      },
    }
  } finally { URL.revokeObjectURL(url) }
}
