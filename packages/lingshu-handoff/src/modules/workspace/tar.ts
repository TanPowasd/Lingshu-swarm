/**
 * Zero-dependency POSIX PAX/ustar tar encoder & Tar-Slip-safe decoder supporting
 * UTF-8 Chinese and >100-byte paths cleanly across Windows and WSL2.
 *
 * @module dsh-swarm/modules/workspace/tar
 */

import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { sha256Buffer } from './lock.js'
import { SWARM_WORKTREE_DIR } from './types.js'

export function validateSafeArchiveRelPosix(rawPath: string): string | null {
  const norm = rawPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').trim()
  if (!norm || norm.includes('\0') || norm.startsWith('/') || /^[A-Za-z]:/.test(norm)) return null
  const parts = norm.split('/')
  if (parts.some(p => p === '' || p === '.' || p === '..' || p.includes(':'))) return null
  if (parts[0] === '.git' || parts[0] === SWARM_WORKTREE_DIR || parts[0] === 'node_modules') return null
  return norm
}

function writeOctalField(header: Buffer, offset: number, length: number, value: number): void {
  const oct = Math.max(0, Math.trunc(value)).toString(8)
  const padded = oct.padStart(length - 1, '0').slice(-(length - 1))
  header.write(padded, offset, length - 1, 'ascii')
  header[offset + length - 1] = 0
}

function finalizeTarHeader(header: Buffer): void {
  header.fill(0x20, 148, 156)
  let sum = 0
  for (let i = 0; i < 512; i += 1) sum += header[i]
  header.write(sum.toString(8).padStart(6, '0').slice(-6), 148, 6, 'ascii')
  header[154] = 0
  header[155] = 0x20
}

function pad512(buf: Buffer): Buffer {
  const rem = buf.byteLength % 512
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(512 - rem)])
}

function buildPaxHeaderRecord(key: string, value: string): Buffer {
  const body = `${key}=${value}\n`
  let len = Buffer.byteLength(body, 'utf8') + 2
  while (true) {
    const candidate = `${len} ${body}`
    const actual = Buffer.byteLength(candidate, 'utf8')
    if (actual === len) return Buffer.from(candidate, 'utf8')
    len = actual
  }
}

function createUstarHeader(name: string, size: number, mode: number, typeflag: string): Buffer {
  const h = Buffer.alloc(512)
  Buffer.from(name, 'utf8').subarray(0, 100).copy(h, 0)
  writeOctalField(h, 100, 8, mode & 0o7777)
  writeOctalField(h, 108, 8, 0)
  writeOctalField(h, 116, 8, 0)
  writeOctalField(h, 124, 12, size)
  writeOctalField(h, 136, 12, Math.floor(Date.now() / 1000))
  h[156] = typeflag.charCodeAt(0)
  h.write('ustar\0', 257, 6, 'ascii')
  h.write('00', 263, 2, 'ascii')
  finalizeTarHeader(h)
  return h
}

/** Build a POSIX PAX/ustar tar buffer supporting UTF-8 Chinese and >100-byte paths. */
export function buildTarArchive(
  entries: readonly { readonly relPosix: string; readonly buf: Buffer; readonly mode?: number }[],
): Buffer {
  const chunks: Buffer[] = []
  for (const entry of entries) {
    const rel = entry.relPosix.replace(/\\/g, '/').replace(/^\.\//, '')
    const nameBytes = Buffer.from(rel, 'utf8')
    const needsPax = nameBytes.byteLength > 100 || nameBytes.some(b => b >= 0x80)
    const fallbackName = needsPax ? `pax-${sha256Buffer(nameBytes).slice(0, 12)}` : rel
    if (needsPax) {
      const paxPayload = buildPaxHeaderRecord('path', rel)
      chunks.push(createUstarHeader(`PaxHeaders/${fallbackName}`, paxPayload.byteLength, 0o644, 'x'))
      chunks.push(pad512(paxPayload))
    }
    chunks.push(createUstarHeader(fallbackName, entry.buf.byteLength, entry.mode ?? 0o644, '0'))
    if (entry.buf.byteLength > 0) chunks.push(pad512(entry.buf))
  }
  chunks.push(Buffer.alloc(1024))
  return Buffer.concat(chunks)
}

function parsePaxRecords(buf: Buffer): Record<string, string> {
  const out: Record<string, string> = {}
  let pos = 0
  while (pos < buf.byteLength) {
    const sp = buf.indexOf(0x20, pos)
    if (sp <= pos) break
    const len = Number(buf.subarray(pos, sp).toString('ascii'))
    if (!Number.isInteger(len) || len <= 0 || pos + len > buf.byteLength) break
    const recBuf = buf.subarray(pos, pos + len)
    const eq = recBuf.indexOf(0x3d)
    if (eq > sp - pos) {
      const key = recBuf.subarray(sp - pos + 1, eq).toString('utf8')
      const val = recBuf.subarray(eq + 1).toString('utf8').replace(/\n$/, '')
      out[key] = val
    }
    pos += len
  }
  return out
}

/** Extract a tar buffer strictly inside `destDir` (blocking traversal, symlinks, `.git`, `.dsh-swarm`). */
export function extractTarArchiveToDir(tarBuf: Buffer, destDir: string): string[] {
  const resolvedDest = resolve(destDir)
  mkdirSync(resolvedDest, { recursive: true })
  const extracted: string[] = []
  let offset = 0
  let nextPaxPath: string | undefined
  let nextGnuLongName: string | undefined

  while (offset + 512 <= tarBuf.byteLength) {
    const header = tarBuf.subarray(offset, offset + 512)
    offset += 512
    if (header.every(b => b === 0)) break

    const sizeStr = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim()
    const size = sizeStr ? parseInt(sizeStr, 8) : 0
    if (!Number.isFinite(size) || size < 0) break
    const modeStr = header.subarray(100, 108).toString('ascii').replace(/\0.*$/, '').trim()
    const mode = modeStr ? parseInt(modeStr, 8) : 0o644
    const typeflag = String.fromCharCode(header[156] || 0x30)

    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '')
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '')
    const data = tarBuf.subarray(offset, offset + size)
    offset += Math.ceil(size / 512) * 512

    if (typeflag === 'x') {
      const recs = parsePaxRecords(data)
      if (typeof recs.path === 'string' && recs.path.length > 0) nextPaxPath = recs.path
      continue
    }
    if (typeflag === 'L') {
      nextGnuLongName = data.toString('utf8').replace(/\0.*$/, '')
      continue
    }
    if (typeflag === 'g') continue

    const fullName = nextPaxPath ?? nextGnuLongName ?? (prefix ? `${prefix}/${rawName}` : rawName)
    nextPaxPath = undefined
    nextGnuLongName = undefined

    if (typeflag !== '0' && typeflag !== '\0') continue
    const safeRel = validateSafeArchiveRelPosix(fullName)
    if (!safeRel) continue

    const targetPath = resolve(resolvedDest, safeRel)
    const normTarget = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath
    const normDest = process.platform === 'win32' ? resolvedDest.toLowerCase() : resolvedDest
    if (!normTarget.startsWith(`${normDest}${process.platform === 'win32' ? '\\' : '/'}`)) continue

    mkdirSync(dirname(targetPath), { recursive: true })
    writeFileSync(targetPath, data)
    if (process.platform !== 'win32' && Number.isFinite(mode) && mode > 0) {
      try { chmodSync(targetPath, mode & 0o777) } catch { /* ignore */ }
    }
    extracted.push(safeRel)
  }

  return extracted
}
