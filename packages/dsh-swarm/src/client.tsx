/** The browser bundle contains only the center and its generic module renderer. */
import { mountCenter } from './platform/center.js'
import type { ClientHost } from './platform/client.js'

export type { FeaturePanelProps, ClientFeature, ClientHost } from './platform/client.js'
export const inject = ['slots', 'sidebarRightTabs', 'sidebarRight', 'connection']

export async function apply(ctx: ClientHost): Promise<void> {
  await mountCenter(ctx, {})
}
