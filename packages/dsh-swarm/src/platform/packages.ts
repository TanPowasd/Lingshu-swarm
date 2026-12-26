import { createHash } from 'node:crypto'
import { z } from 'zod'
import { FEATURE_ID, MAX_NATIVE_BYTES, MAX_PACKAGE_BYTES, RESERVED_IDS, type ModuleSummary } from './feature.js'

/** An error intended for the owner. Never pass through code, paths or stack traces from packages. */
export class ModuleError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

export const moduleId = z.string().max(52).regex(FEATURE_ID).refine(id => !RESERVED_IDS.has(id))
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const label = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+$/)
const fields = z.array(z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/).refine(name => name !== 'constructor' && name !== 'prototype'),
  label: label(48),
  type: z.enum(['text', 'textarea', 'select']),
  placeholder: label(200).optional(),
  choices: z.array(label(80)).min(1).max(32).optional(),
  initial: z.string().max(4096).optional(),
  required: z.boolean().optional(),
}).refine(field => field.type === 'select'
  ? !!field.choices && (!field.initial || field.choices.includes(field.initial))
  : !field.choices)).min(1).max(12).refine(values => new Set(values.map(f => f.name)).size === values.length)

const base = {
  format: z.literal('lingshu-module/v1'),
  id: moduleId,
  version: z.string().max(60).regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[a-zA-Z0-9.-]+)?$/),
  title: label(64),
  description: label(320),
  author: label(80).optional(),
  requires: z.array(moduleId).max(24).optional(),
  skill: z.strictObject({
    description: label(1024), content: z.string().trim().min(1).max(65536),
    references: z.record(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,80}\.md$/),
      z.string().max(128 * 1024)).refine(files => Object.keys(files).length <= 48).optional(),
  }).optional(),
}
const program = z.string().min(1).max(MAX_PACKAGE_BYTES)
export const packageSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...base, kind: z.literal('portable'), program,
    form: z.strictObject({ fields, action: label(28) }),
    tool: z.boolean().optional(),
  }),
  z.strictObject({
    ...base, kind: z.literal('native'), server: z.string().min(1).max(MAX_NATIVE_BYTES),
    client: z.string().min(1).max(MAX_NATIVE_BYTES).optional(), style: z.string().max(1024 * 1024).optional(),
    inject: z.array(z.string().regex(/^[a-zA-Z][A-Za-z0-9_.-]{0,80}$/)).max(32).optional(),
    after: z.array(moduleId).max(24).optional(),
  }),
]).refine(pkg => !pkg.requires?.includes(pkg.id) && new Set(pkg.requires).size === (pkg.requires?.length ?? 0))

export type ModulePackage = z.infer<typeof packageSchema>
export type Portable = Extract<ModulePackage, { kind: 'portable' }>
export type Native = Extract<ModulePackage, { kind: 'native' }>

export const packageSource = z.union([z.strictObject({ file: program }), z.strictObject({ local: digest })])
const revision = z.number().int().nonnegative()
export const changeSchema = z.discriminatedUnion('op', [
  z.strictObject({ revision, op: z.literal('install'), source: packageSource, digest }),
  z.strictObject({ revision, op: z.literal('replace'), id: moduleId, source: packageSource, digest, previous: digest, trust: digest.optional() }),
  z.strictObject({ revision, op: z.enum(['restore', 'disable', 'uninstall']), id: moduleId }),
  z.strictObject({ revision, op: z.literal('enable'), id: moduleId, trust: digest.optional() }),
])

export function decodePackage(text: string): ModulePackage {
  const bytes = Buffer.byteLength(text)
  if (bytes > MAX_NATIVE_BYTES) throw new ModuleError('TOO_LARGE', '模块包超过 8 MiB。')
  let parsed: unknown
  try { parsed = JSON.parse(text.replace(/^\uFEFF/, '')) } catch {
    throw new ModuleError('BAD_JSON', '无法解析文件。请选择 UTF-8 编码的 .lingshu.json 模块包。')
  }
  const result = packageSchema.safeParse(parsed)
  if (!result.success) {
    const field = result.error.issues[0]?.path.join('.') || '格式或依赖'
    throw new ModuleError('BAD_PACKAGE', '模块包校验失败，请检查 ' + field + '。仅支持 lingshu-module/v1。')
  }
  if (result.data.kind === 'portable' && bytes > MAX_PACKAGE_BYTES) throw new ModuleError('TOO_LARGE', '轻量模块包超过 1 MiB。')
  return result.data
}

/** Fingerprint the validated data. This detects changes, it is not a publisher signature. */
export function fingerprint(pkg: ModulePackage) {
  return createHash('sha256').update(JSON.stringify(pkg)).digest('hex')
}

export function describePackage(pkg: ModulePackage): ModuleSummary {
  return {
    id: pkg.id, title: pkg.title, version: pkg.version, description: pkg.description,
    origin: pkg.kind, author: pkg.author, digest: fingerprint(pkg), requires: pkg.requires ?? [],
    ...(pkg.skill ? { skill: 'lingshu-' + pkg.id } : {}),
    ...(pkg.kind === 'native' && pkg.client ? { customPanel: true } : {}),
    ...(pkg.kind === 'portable' ? { form: pkg.form } : {}),
    ...(pkg.kind === 'portable' && pkg.tool ? { tool: 'lingshu_' + pkg.id.replaceAll('-', '_') } : {}),
  }
}
