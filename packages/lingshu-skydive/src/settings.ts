import { z } from 'zod'
import { maxDocument } from './plan.js'
import { maxHtml } from './browser/index.js'

const app = z.string().trim().regex(/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,70}$/u)
  .transform(s => s.replace(/\.exe$/i, ''))
export const applicationNames = z.array(app).max(24)
const page = z.strictObject({
  title: z.string().trim().min(1).max(64),
  url: z.string().max(2048).refine(value => {
    try {
      const url = new URL(value)
      return (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))
        && !url.username && !url.password && !url.hash
    } catch { return false }
  }),
})
export const settingsSchema = z.strictObject({
  windowsApps: applicationNames.default([]),
  pages: z.array(page).max(12).default([]),
  localModels: z.boolean().default(true),
  browserTabs: z.boolean().default(true),
})

const route = z.union([
  z.strictObject({ via: z.literal('session') }),
  z.strictObject({ via: z.enum(['studio', 'ollama']), model: z.string().min(1).max(180) }),
])
const target = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('report') }),
  z.strictObject({ kind: z.literal('document'), text: z.string().max(maxDocument) }),
  z.strictObject({ kind: z.literal('form'), html: z.string().min(1).max(maxHtml) }),
  z.strictObject({ kind: z.literal('page'), index: z.number().int().min(0).max(11) }),
  z.strictObject({ kind: z.literal('window'), token: z.string().regex(/^[0-9a-f]{32}$/) }),
  z.strictObject({ kind: z.literal('tab'), token: z.string().uuid() }),
])
const base = {
  sessionId: z.string().min(1).max(512),
  client: z.string().min(12).max(100).regex(/^[a-z0-9-]+$/i),
}
const versioned = { ...base, revision: z.number().int().nonnegative() }
export const ops = {
  status: z.strictObject({ ...base, since: z.number().int().nonnegative().optional() }),
  models: z.strictObject({ ...base, via: z.enum(['studio', 'ollama']) }),
  windows: z.strictObject(base),
  pair: z.strictObject(base),
  paired: z.strictObject({ ...base, token: z.string().uuid() }),
  unpair: z.strictObject({ ...base, token: z.string().uuid() }),
  direct: z.strictObject({
    ...versioned, id: z.number().int().positive(), value: z.string().max(maxDocument),
    append: z.boolean().default(false),
  }),
  transcribe: z.strictObject({
    ...versioned, provider: z.string().min(1).max(180),
    audio: z.string().min(62).max(720000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }),
  open: z.strictObject({ ...versioned, target }),
  start: z.strictObject({
    ...versioned, task: z.string().trim().min(1).max(1600),
    route, mode: z.enum(['guide', 'edit']), auto: z.boolean(), pace: z.union([z.literal(0), z.literal(600)]),
  }),
  confirm: z.strictObject({ ...versioned, token: z.string().uuid() }),
  undo: z.strictObject(versioned),
  refresh: z.strictObject(versioned),
  preview: z.strictObject({ ...base, version: z.number().int().positive() }),
  download: z.strictObject(versioned),
  stop: z.strictObject({ ...base, pause: z.boolean(), leave: z.boolean().optional() }),
  close: z.strictObject(versioned),
}
