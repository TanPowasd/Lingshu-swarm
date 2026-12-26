/**
 * Interactive Git Tree `LandDiffModal` for `dsh-swarm`.
 *
 * Triggered from the sidebar's `预览并合入` button on a worker's Git Tree:
 * 1. Calls `/dsh-swarm` RPC `previewLand` (`{ sessionId, workerName }`).
 * 2. Displays file-level selective land checkboxes, scope/build-artifact warning badges
 *    (`超出职责路径` / `疑似构建产物`), and syntax-tinted unified diff.
 * 3. Guards against merge conflicts: disables blind confirm-land when `previewConflict`
 *    or conflict markers exist and offers 1-click `发回 @<member> 自动消解冲突`.
 * 4. Lazy-loads full untruncated single-file diffs via `getFileDiff` RPC.
 * 5. Displays live Verified Shadow Integration Queue progress (`ShadowVerifyStatus`)
 *    plus an explicit `跳过影子验证直接合入` (`skipVerify: true`) escape hatch, and
 *    applies selected files via `landMember` RPC (`includeFiles`, `skipVerify`).
 *
 * Zero `zod` or Node runtime imports; type-only imports from `../protocol.js`.
 */

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PixelBee, formatRuntimeChip, getBeeTileStyle, type PixelBeeState } from './HiveDagView.js'
import type {
  LandPreviewFile,
  LandPreviewResult,
  LandResult,
  MemberRole,
  ShadowVerifyStatus,
  SwarmRpcPayloads,
  SwarmRpcReplies,
} from '../protocol.js'

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export type LandFileStatus = LandPreviewFile['status']
export type { LandPreviewFile, LandPreviewResult }

export type LandDiffRpcRequest = <
  M extends 'previewLand' | 'landWorker' | 'landMember' | 'getFileDiff' | 'steerWorker' | 'rejectAndRetryWorker',
>(
  method: M,
  params: SwarmRpcPayloads[M],
  signal: AbortSignal,
) => Promise<SwarmRpcReplies[M]>

export interface LandDiffModalProps {
  readonly open: boolean
  readonly sessionId: string
  readonly workerName: string
  readonly workerRole?: MemberRole
  readonly workerAgentRuntime?: string
  readonly workerAgentEnv?: 'host' | 'wsl'
  readonly workspacePath?: string
  readonly ownedPaths?: readonly string[]
  readonly shadowVerify?: ShadowVerifyStatus | null
  readonly request: LandDiffRpcRequest
  /** Optional preloaded preview (useful for SSR/testing or immediate display). */
  readonly initialPreview?: LandPreviewResult | null
  readonly onClose: () => void
  readonly onLanded?: (result: LandResult) => void
  readonly onSteerSent?: (workerName: string, message: string) => void
}

// ---------------------------------------------------------------------------
// Unified Diff Parser (pure, exported for testing)
// ---------------------------------------------------------------------------

export type DiffLineKind = 'meta' | 'hunk' | 'add' | 'del' | 'context' | 'conflict'

export interface ParsedDiffLine {
  readonly kind: DiffLineKind
  readonly content: string
  readonly oldNo: number | null
  readonly newNo: number | null
}

export interface ParsedDiffFile {
  readonly id: string
  readonly path: string
  readonly additions: number
  readonly deletions: number
  readonly hasConflictMarker: boolean
  readonly lines: readonly ParsedDiffLine[]
}

interface LoadedFileDiffState {
  readonly loading: boolean
  readonly loadedFull: boolean
  readonly parsed: ParsedDiffFile | null
  readonly error: string
}

const HUNK_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/
const DIFF_GIT_RE = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/
const CONFLICT_MARKER_RE = /^(?:<<<<<<<|=======|>>>>>>>)(?:\s|$)/

function stripQuotes(raw: string): string {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1)
  }
  return raw
}

function unprefixPath(raw: string): string {
  const clean = stripQuotes(raw.trim())
  if (clean === '/dev/null') return ''
  if (clean.startsWith('a/') || clean.startsWith('b/')) return clean.slice(2)
  return clean
}

/**
 * Parse a unified `git diff` string into structured per-file sections with old/new line numbers.
 */
export function parseUnifiedDiff(diffText: string): ParsedDiffFile[] {
  if (!diffText || !diffText.trim()) return []
  const rawLines = diffText.split(/\r?\n/)
  const sections: Array<{
    path: string
    additions: number
    deletions: number
    hasConflictMarker: boolean
    lines: ParsedDiffLine[]
  }> = []

  let current: (typeof sections)[number] | null = null
  let oldLine = 0
  let newLine = 0
  let inHunk = false

  const ensureCurrent = (fallbackPath: string) => {
    if (!current) {
      current = {
        path: fallbackPath,
        additions: 0,
        deletions: 0,
        hasConflictMarker: false,
        lines: [],
      }
      sections.push(current)
    }
    return current
  }

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i]
    // Skip trailing empty line after final newline.
    if (i === rawLines.length - 1 && line === '') continue

    const gitMatch = DIFF_GIT_RE.exec(line)
    if (gitMatch) {
      current = {
        path: unprefixPath(gitMatch[2]) || unprefixPath(gitMatch[1]),
        additions: 0,
        deletions: 0,
        hasConflictMarker: false,
        lines: [],
      }
      sections.push(current)
      inHunk = false
      oldLine = 0
      newLine = 0
      continue
    }

    if (line.startsWith('--- ')) {
      const target = ensureCurrent('变更文件')
      const candidate = unprefixPath(line.slice(4))
      if (candidate && (!target.path || target.path === '变更文件')) target.path = candidate
      target.lines.push({ kind: 'meta', content: line, oldNo: null, newNo: null })
      continue
    }

    if (line.startsWith('+++ ')) {
      const target = ensureCurrent('变更文件')
      const candidate = unprefixPath(line.slice(4))
      if (candidate) target.path = candidate
      target.lines.push({ kind: 'meta', content: line, oldNo: null, newNo: null })
      continue
    }

    const hunkMatch = HUNK_RE.exec(line)
    if (hunkMatch) {
      const target = ensureCurrent('变更文件')
      oldLine = Number.parseInt(hunkMatch[1], 10)
      newLine = Number.parseInt(hunkMatch[2], 10)
      inHunk = true
      target.lines.push({ kind: 'hunk', content: line, oldNo: null, newNo: null })
      continue
    }

    if (!inHunk) {
      const target = ensureCurrent('变更文件')
      if (CONFLICT_MARKER_RE.test(line)) {
        target.hasConflictMarker = true
        target.lines.push({ kind: 'conflict', content: line, oldNo: null, newNo: null })
      } else {
        target.lines.push({ kind: 'meta', content: line, oldNo: null, newNo: null })
      }
      continue
    }

    const target = ensureCurrent('变更文件')
    const bodyText = line.slice(1)
    if (CONFLICT_MARKER_RE.test(line) || (line.length > 0 && CONFLICT_MARKER_RE.test(bodyText))) {
      target.hasConflictMarker = true
      target.lines.push({
        kind: 'conflict',
        content: line,
        oldNo: null,
        newNo: null,
      })
      continue
    }

    if (line.startsWith('+')) {
      target.additions += 1
      target.lines.push({ kind: 'add', content: line, oldNo: null, newNo: newLine })
      newLine += 1
    } else if (line.startsWith('-')) {
      target.deletions += 1
      target.lines.push({ kind: 'del', content: line, oldNo: oldLine, newNo: null })
      oldLine += 1
    } else if (line.startsWith('\\')) {
      target.lines.push({ kind: 'meta', content: line, oldNo: null, newNo: null })
    } else {
      target.lines.push({ kind: 'context', content: line, oldNo: oldLine, newNo: newLine })
      oldLine += 1
      newLine += 1
    }
  }

  return sections.map((sec, idx) => ({
    id: `diff-${idx}-${sec.path}`,
    path: sec.path,
    additions: sec.additions,
    deletions: sec.deletions,
    hasConflictMarker: sec.hasConflictMarker,
    lines: sec.lines,
  }))
}

// ---------------------------------------------------------------------------
// Labels & Inline Icons
// ---------------------------------------------------------------------------

const FILE_STATUS_LABEL: Readonly<Record<LandFileStatus, string>> = {
  A: '新增',
  M: '修改',
  D: '删除',
  R: '重命名',
}

const FILE_STATUS_CLASS: Readonly<Record<LandFileStatus, string>> = {
  A: 'sw-diff-file-a',
  M: 'sw-diff-file-m',
  D: 'sw-diff-file-d',
  R: 'sw-diff-file-r',
}

const ROLE_LABEL: Readonly<Record<MemberRole, string>> = {
  coordinator: '协调者',
  worker: '执行者',
  verifier: '验证者',
  critic: '攻坚专家',
}

const SHADOW_PHASE_LABEL: Readonly<Record<ShadowVerifyStatus['phase'], string>> = {
  idle: '待命',
  applying: '正在同步影子集成树…',
  verifying: '影子集成验证中…',
  passed: '影子集成验证通过，已安全合入主工作树',
  failed: '影子集成验证未通过（主工作树保持完好）',
}

function CloseIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden="true">
      <line x1="4" y1="4" x2="12" y2="12" />
      <line x1="12" y1="4" x2="4" y2="12" />
    </svg>
  )
}

function MergeIcon() {
  return (
    <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="18" cy="18" r="3" />
      <circle cx="6" cy="6" r="3" />
      <path d="M6 21V9a9 9 0 0 0 9 9" />
    </svg>
  )
}

function WarnIcon() {
  return (
    <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}

function shortenPath(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/').filter(Boolean)
  if (parts.length <= 3) return p
  return `…/${parts.slice(-3).join('/')}`
}

function buildInitialCheckedSet(res: LandPreviewResult | null | undefined): Set<string> {
  if (!res?.ok || res.files.length === 0) return new Set()
  const nonArtifacts = res.files.filter((f) => !f.buildArtifactWarning)
  if (nonArtifacts.length > 0) {
    return new Set(nonArtifacts.map((f) => f.path))
  }
  // If every changed file is flagged as a build artifact, uncheck by default so user opts in deliberately.
  return new Set()
}

// ---------------------------------------------------------------------------
// LandDiffModal Component
// ---------------------------------------------------------------------------

/**
 * Interactive preview-and-land modal for a worker's Git Tree.
 */
export function LandDiffModal({
  open,
  sessionId,
  workerName,
  workerRole,
  workerAgentRuntime,
  workerAgentEnv,
  workspacePath,
  ownedPaths,
  shadowVerify,
  request,
  initialPreview,
  onClose,
  onLanded,
  onSteerSent,
}: LandDiffModalProps) {
  const titleId = useId()
  const descId = useId()
  const [preview, setPreview] = useState<LandPreviewResult | null>(initialPreview ?? null)
  const [loading, setLoading] = useState<boolean>(open && initialPreview === undefined)
  const [previewError, setPreviewError] = useState<string>(() => (
    initialPreview && !initialPreview.ok
      ? (initialPreview.error || '无法生成变更预览，请确认工作树状态后重试。')
      : ''
  ))
  const [previewConflict, setPreviewConflict] = useState<string>(() => (
    initialPreview && initialPreview.ok && initialPreview.error ? initialPreview.error : ''
  ))
  const [selectedFile, setSelectedFile] = useState<string | null>(null)
  const [checkedFiles, setCheckedFiles] = useState<Set<string>>(() => buildInitialCheckedSet(initialPreview))
  const [skipVerify, setSkipVerify] = useState(false)
  const [loadedFileDiffs, setLoadedFileDiffs] = useState<Record<string, LoadedFileDiffState>>({})
  const [sendBackPhase, setSendBackPhase] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [sendBackError, setSendBackError] = useState('')

  const [applyPhase, setApplyPhase] = useState<'idle' | 'applying' | 'success' | 'error'>('idle')
  const [landResult, setLandResult] = useState<LandResult | null>(null)
  const [applyError, setApplyError] = useState<string>('')
  const [reloadTick, setReloadTick] = useState<number>(0)

  const mountedRef = useRef(true)
  const applyAbortRef = useRef<AbortController | null>(null)
  const auxAbortRef = useRef<AbortController | null>(null)
  const applyPhaseRef = useRef(applyPhase)
  const onCloseRef = useRef(onClose)
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  applyPhaseRef.current = applyPhase
  onCloseRef.current = onClose

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      applyAbortRef.current?.abort()
      auxAbortRef.current?.abort()
    }
  }, [])

  // Capture/restore focus and bind Escape strictly per open/close lifecycle (never steal focus on parent re-render).
  useEffect(() => {
    if (!open || typeof document === 'undefined' || typeof window === 'undefined') return undefined
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeBtnRef.current?.focus()

    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && applyPhaseRef.current !== 'applying') {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      previousFocusRef.current?.focus?.()
    }
  }, [open])

  // Fetch `previewLand` whenever modal opens or worker/session changes.
  useEffect(() => {
    if (!open) return undefined
    setSelectedFile(null)
    setApplyPhase('idle')
    setLandResult(null)
    setApplyError('')
    setPreviewConflict('')
    setSkipVerify(false)
    setLoadedFileDiffs({})
    setSendBackPhase('idle')
    setSendBackError('')

    if (initialPreview !== undefined && reloadTick === 0) {
      setPreview(initialPreview)
      setCheckedFiles(buildInitialCheckedSet(initialPreview))
      setLoading(false)
      setPreviewError(initialPreview && !initialPreview.ok ? (initialPreview.error || '无法生成变更预览，请确认工作树状态后重试。') : '')
      setPreviewConflict(initialPreview && initialPreview.ok && initialPreview.error ? initialPreview.error : '')
      return undefined
    }

    const ac = new AbortController()
    setLoading(true)
    setPreviewError('')
    setPreviewConflict('')
    setPreview(null)
    setCheckedFiles(new Set())

    void request('previewLand', { sessionId, workerName }, ac.signal)
      .then((res) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setPreview(res)
        setCheckedFiles(buildInitialCheckedSet(res))
        if (!res.ok) {
          setPreviewError(res.error || '无法生成变更预览，请确认工作树状态后重试。')
        } else if (res.error) {
          setPreviewConflict(res.error)
        }
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setPreviewError(err instanceof Error && err.message ? err.message : '加载变更预览失败，请重试。')
      })
      .finally(() => {
        if (mountedRef.current && !ac.signal.aborted) setLoading(false)
      })

    return () => ac.abort()
  }, [open, sessionId, workerName, request, initialPreview, reloadTick])

  const parsedFiles = useMemo<ParsedDiffFile[]>(() => {
    if (!preview?.diff) return []
    return parseUnifiedDiff(preview.diff)
  }, [preview?.diff])

  const fileCounts = useMemo(() => {
    const counts = { A: 0, M: 0, D: 0, R: 0 }
    if (!preview) return counts
    for (const f of preview.files) {
      counts[f.status] += 1
    }
    return counts
  }, [preview])

  const fileMetaByPath = useMemo(() => {
    const map = new Map<string, LandPreviewFile>()
    if (!preview) return map
    for (const f of preview.files) map.set(f.path, f)
    return map
  }, [preview])

  const effectiveParsedFiles = useMemo<ParsedDiffFile[]>(() => {
    const out: ParsedDiffFile[] = []
    const seenPaths = new Set<string>()
    for (const f of parsedFiles) {
      seenPaths.add(f.path)
      const override = loadedFileDiffs[f.path]?.parsed
      out.push(override ?? f)
    }
    // Include any truncated file that was loaded on demand even if omitted from initial diff string.
    if (preview) {
      for (const meta of preview.files) {
        if (!seenPaths.has(meta.path) && loadedFileDiffs[meta.path]?.parsed) {
          out.push(loadedFileDiffs[meta.path].parsed!)
        }
      }
    }
    return out
  }, [parsedFiles, loadedFileDiffs, preview])

  const hasConflictMarkers = useMemo(
    () => effectiveParsedFiles.some((f) => f.hasConflictMarker),
    [effectiveParsedFiles],
  )

  const visibleDiffFiles = useMemo(() => {
    if (!selectedFile) return effectiveParsedFiles
    return effectiveParsedFiles.filter((f) => f.path === selectedFile)
  }, [effectiveParsedFiles, selectedFile])

  const missingDiffMetas = useMemo(() => {
    if (!preview) return []
    const present = new Set(effectiveParsedFiles.map((f) => f.path))
    return preview.files.filter(
      (f) => !present.has(f.path) && (selectedFile === null || selectedFile === f.path),
    )
  }, [preview, effectiveParsedFiles, selectedFile])

  const totalAdditions = useMemo(
    () => effectiveParsedFiles.reduce((acc, f) => acc + f.additions, 0),
    [effectiveParsedFiles],
  )
  const totalDeletions = useMemo(
    () => effectiveParsedFiles.reduce((acc, f) => acc + f.deletions, 0),
    [effectiveParsedFiles],
  )

  if (!open) return null

  const previewFiles = preview?.files ?? []
  const hasFiles = previewFiles.length > 0 || parsedFiles.length > 0
  const hasBuildArtifacts = previewFiles.some((f) => Boolean(f.buildArtifactWarning))
  const hasScopeWarnings = previewFiles.some((f) => Boolean(f.ownedPathWarning))
  const checkedCount = previewFiles.length > 0
    ? previewFiles.filter((f) => checkedFiles.has(f.path)).length
    : parsedFiles.length
  const allChecked = previewFiles.length > 0 && checkedCount === previewFiles.length
  const hasConflict = Boolean(previewConflict) || hasConflictMarkers

  const activeShadowVerify: ShadowVerifyStatus | null =
    landResult?.shadowVerify && landResult.shadowVerify.phase !== 'idle'
      ? landResult.shadowVerify
      : shadowVerify && shadowVerify.member === workerName && shadowVerify.phase !== 'idle'
        ? shadowVerify
        : null

  const canConfirmLand =
    !loading
    && Boolean(preview?.ok)
    && hasFiles
    && checkedCount > 0
    && !hasConflict
    && applyPhase !== 'applying'
    && applyPhase !== 'success'

  const runtimeChip = formatRuntimeChip(workerAgentRuntime, workerAgentEnv)

  const workerBeeState: PixelBeeState = hasConflict || applyPhase === 'error'
    ? 'blocked'
    : applyPhase === 'success'
      ? 'landed'
      : applyPhase === 'applying'
        ? 'working'
        : 'waiting'

  const toggleFileChecked = (filePath: string) => {
    setCheckedFiles((prev) => {
      const next = new Set(prev)
      if (next.has(filePath)) next.delete(filePath)
      else next.add(filePath)
      return next
    })
  }

  const handleSelectAll = () => {
    setCheckedFiles(new Set(previewFiles.map((f) => f.path)))
  }

  const handleUnselectAll = () => {
    setCheckedFiles(new Set())
  }

  const handleUncheckBuildArtifacts = () => {
    setCheckedFiles((prev) => {
      const next = new Set(prev)
      for (const f of previewFiles) {
        if (f.buildArtifactWarning) next.delete(f.path)
      }
      return next
    })
  }

  const handleLoadFullDiff = (filePath: string) => {
    if (loadedFileDiffs[filePath]?.loading) return
    const ac = new AbortController()
    auxAbortRef.current = ac
    setLoadedFileDiffs((prev) => ({
      ...prev,
      [filePath]: { loading: true, loadedFull: false, parsed: prev[filePath]?.parsed ?? null, error: '' },
    }))
    void request('getFileDiff', { sessionId, workerName, filePath }, ac.signal)
      .then((res) => {
        if (!mountedRef.current || ac.signal.aborted) return
        if (!res.ok) {
          setLoadedFileDiffs((prev) => ({
            ...prev,
            [filePath]: {
              loading: false,
              loadedFull: false,
              parsed: prev[filePath]?.parsed ?? null,
              error: res.error || '加载完整差异失败',
            },
          }))
          return
        }
        const parsedList = parseUnifiedDiff(res.diff)
        const matched = parsedList.find((p) => p.path === filePath) ?? parsedList[0] ?? null
        setLoadedFileDiffs((prev) => ({
          ...prev,
          [filePath]: {
            loading: false,
            loadedFull: !res.truncated,
            parsed: matched,
            error: '',
          },
        }))
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setLoadedFileDiffs((prev) => ({
          ...prev,
          [filePath]: {
            loading: false,
            loadedFull: false,
            parsed: prev[filePath]?.parsed ?? null,
            error: err instanceof Error && err.message ? err.message : '加载完整差异失败',
          },
        }))
      })
  }

  const handleSendBackConflict = () => {
    if (sendBackPhase === 'sending') return
    const ac = new AbortController()
    auxAbortRef.current = ac
    setSendBackPhase('sending')
    setSendBackError('')
    const conflictContext = previewConflict
      || '检测到合并冲突或冲突标记（<<<<<<< / >>>>>>>），请在工作树内基于最新主线消解冲突并通过验证后重新汇报。'

    void request(
      'rejectAndRetryWorker',
      { sessionId, workerName, reason: conflictContext },
      ac.signal,
    )
      .catch((err: unknown) => {
        // Fallback to steerWorker if server/mock only handles steerWorker
        if (ac.signal.aborted) throw err
        return request(
          'steerWorker',
          { sessionId, workerName, message: `[冲突需消解] ${conflictContext}` },
          ac.signal,
        )
      })
      .then(() => {
        if (!mountedRef.current || ac.signal.aborted) return
        setSendBackPhase('sent')
        onSteerSent?.(workerName, conflictContext)
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setSendBackPhase('error')
        setSendBackError(err instanceof Error && err.message ? err.message : '发回成员消解冲突失败，请重试。')
      })
  }

  const handleConfirmLand = () => {
    if (!canConfirmLand) return
    applyAbortRef.current?.abort()
    const ac = new AbortController()
    applyAbortRef.current = ac
    setApplyPhase('applying')
    setApplyError('')

    const includeFiles = previewFiles.length > 0
      ? previewFiles.filter((f) => checkedFiles.has(f.path)).map((f) => f.path)
      : undefined

    void request(
      'landMember',
      {
        sessionId,
        workerName,
        includeFiles,
        skipVerify: skipVerify || undefined,
      },
      ac.signal,
    )
      .then((res) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setLandResult(res)
        if (res.ok) {
          setApplyPhase('success')
          onLanded?.(res)
        } else {
          setApplyPhase('error')
          setApplyError(res.conflict || res.summary || '合入主工作树时发生冲突或验证未通过。')
        }
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setApplyPhase('error')
        setApplyError(err instanceof Error && err.message ? err.message : '合入请求失败，请重试。')
      })
      .finally(() => {
        if (applyAbortRef.current === ac) applyAbortRef.current = null
      })
  }

  const handleBackdropClick = () => {
    if (applyPhase !== 'applying') onClose()
  }

  const modalNode = (
    <div
      className="sw-scope sw-modal-root sw-modal-backdrop"
      role="presentation"
      data-swarm-land-modal=""
      onClick={handleBackdropClick}
    >
      <div
        className="sw-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="sw-modal-head">
          <div
            className="sw-bee-tile sw-bee-tile-sm sw-modal-bee-tile"
            style={getBeeTileStyle(workerName, false)}
            aria-hidden="true"
          >
            <PixelBee name={workerName} state={workerBeeState} scale={1} />
          </div>
          <div className="sw-modal-title-group">
            <h2 id={titleId} className="sw-modal-title">
              预览并合入 @{workerName}
              {workerRole && (
                <span className={`sw-modal-role sw-pill-role-${workerRole}`}>
                  {ROLE_LABEL[workerRole]}
                </span>
              )}
              {runtimeChip && (
                <span className={runtimeChip.isWsl ? 'sw-runtime-chip sw-runtime-chip-wsl' : 'sw-runtime-chip'}>
                  {runtimeChip.label}
                </span>
              )}
            </h2>
            <p id={descId} className="sw-modal-subtitle">
              {preview?.baseSha ? (
                <span className="sw-modal-meta-item">基准提交 {preview.baseSha.slice(0, 8)}</span>
              ) : null}
              {workspacePath ? (
                <span className="sw-modal-meta-item" title={workspacePath}>{shortenPath(workspacePath)}</span>
              ) : null}
              {ownedPaths && ownedPaths.length > 0 ? (
                <span className="sw-modal-meta-item" title={ownedPaths.join('\n')}>
                  负责范围：{ownedPaths.join(', ')}
                </span>
              ) : null}
              {!preview?.baseSha && !workspacePath && !(ownedPaths && ownedPaths.length > 0) && (
                <span>将工作树中的新增、修改与删除安全应用到主工作树</span>
              )}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="sw-modal-close"
            aria-label="关闭预览弹窗"
            disabled={applyPhase === 'applying'}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </header>

        {/* Status / Conflict / Result Banners */}
        {applyPhase === 'success' && landResult && (
          <div className="sw-modal-banner sw-modal-banner-ok" role="status">
            <CheckIcon />
            <div className="sw-modal-banner-body">
              <strong>
                已成功合入主工作树（{landResult.appliedFiles.length} 个文件
                {landResult.landId ? ` · #${landResult.landId.slice(0, 8)}` : ''}）
              </strong>
              {landResult.summary && <span>{landResult.summary}</span>}
            </div>
          </div>
        )}

        {(applyPhase === 'error' || previewError || hasConflict) && applyPhase !== 'success' && (
          <div className="sw-modal-banner sw-modal-banner-danger" role="alert">
            <WarnIcon />
            <div className="sw-modal-banner-body">
              <strong>
                {applyPhase === 'error'
                  ? '合入冲突或验证未通过（主工作树已安全保留）'
                  : previewError
                    ? '变更预览加载失败'
                    : previewConflict
                      ? '检测到潜在合入冲突（工作树已安全保留）'
                      : '检测到潜在冲突标记'}
              </strong>
              <span>
                {applyPhase === 'error'
                  ? applyError
                  : previewError || previewConflict || '补丁内包含 <<<<<<< / >>>>>>> 冲突标记，已禁用直接合入，请发回作者消解冲突。'}
              </span>
              {sendBackPhase === 'sent' && (
                <span className="sw-modal-banner-note">已发回 @{workerName} 处理冲突，工作树保留待更新。</span>
              )}
              {sendBackPhase === 'error' && sendBackError && (
                <span className="sw-modal-banner-note">{sendBackError}</span>
              )}
            </div>
            <div className="sw-modal-banner-actions">
              {previewError && !loading && (
                <button
                  type="button"
                  className="sw-modal-btn sw-modal-btn-ghost"
                  onClick={() => setReloadTick((v) => v + 1)}
                >
                  重新加载
                </button>
              )}
              {hasConflict && sendBackPhase !== 'sent' && (
                <button
                  type="button"
                  className="sw-modal-btn sw-modal-btn-primary"
                  disabled={sendBackPhase === 'sending'}
                  onClick={handleSendBackConflict}
                >
                  {sendBackPhase === 'sending' ? '正在发回…' : `发回 @${workerName} 自动消解冲突`}
                </button>
              )}
            </div>
          </div>
        )}

        {preview?.truncated && applyPhase !== 'success' && (
          <div className="sw-modal-banner sw-modal-banner-warn" role="status">
            <WarnIcon />
            <div className="sw-modal-banner-body">
              <span>变更内容较长，预览已截断展示前段内容；可点击单文件卡片上的「加载完整 Diff」按需拉取，确认合入时仍会应用勾选文件的完整补丁。</span>
            </div>
          </div>
        )}

        {(hasScopeWarnings || hasBuildArtifacts) && !loading && preview?.ok && applyPhase !== 'success' && (
          <div className="sw-modal-banner sw-modal-banner-warn" role="status">
            <WarnIcon />
            <div className="sw-modal-banner-body">
              <span>
                {hasScopeWarnings ? '部分文件超出成员声明的负责路径（超出职责路径）。' : ''}
                {hasBuildArtifacts ? '检测到疑似构建产物，已默认取消勾选以避免误合入。' : ''}
              </span>
            </div>
          </div>
        )}

        {/* Verified Shadow Integration Queue Progress Panel */}
        {(activeShadowVerify || (applyPhase === 'applying' && !skipVerify)) && (
          <div
            className={`sw-shadow-verify-panel sw-shadow-verify-${activeShadowVerify?.phase ?? 'verifying'}`}
            role="status"
            aria-live="polite"
          >
            <div className="sw-shadow-verify-head">
              {(activeShadowVerify?.phase === 'applying' || activeShadowVerify?.phase === 'verifying' || !activeShadowVerify) && (
                <span className="sw-diff-spinner sw-diff-spinner-btn" aria-hidden="true" />
              )}
              <strong className="sw-shadow-verify-title">
                {activeShadowVerify ? SHADOW_PHASE_LABEL[activeShadowVerify.phase] : '影子集成验证中…'}
              </strong>
              {activeShadowVerify?.command && (
                <code className="sw-shadow-verify-cmd" title={activeShadowVerify.command}>
                  {activeShadowVerify.command}
                </code>
              )}
            </div>
            {(activeShadowVerify?.phase === 'applying' || activeShadowVerify?.phase === 'verifying' || !activeShadowVerify) && (
              <div className="sw-shadow-verify-bar sw-verify-bar-active" aria-hidden="true" />
            )}
            {activeShadowVerify?.summary && (
              <div className="sw-shadow-verify-summary">{activeShadowVerify.summary}</div>
            )}
            {activeShadowVerify?.tailLines && activeShadowVerify.tailLines.length > 0 && (
              <pre className="sw-shadow-verify-tail">
                {activeShadowVerify.tailLines.join('\n')}
              </pre>
            )}
          </div>
        )}

        {/* File Summary Pills & Selective Land Checkboxes */}
        {!loading && preview?.ok && preview.files.length > 0 && (
          <div className="sw-diff-toolbar">
            <div className="sw-diff-counts">
              <span className="sw-diff-stat-total">{preview.files.length} 个文件</span>
              <span className="sw-diff-selected-count sw-tabular">已选 {checkedCount}/{preview.files.length}</span>
              {fileCounts.A > 0 && <span className="sw-diff-count sw-diff-count-a">+{fileCounts.A} 新增</span>}
              {fileCounts.M > 0 && <span className="sw-diff-count sw-diff-count-m">{fileCounts.M} 修改</span>}
              {fileCounts.D > 0 && <span className="sw-diff-count sw-diff-count-d">-{fileCounts.D} 删除</span>}
              {fileCounts.R > 0 && <span className="sw-diff-count sw-diff-count-r">{fileCounts.R} 重命名</span>}

              <div className="sw-diff-select-controls">
                <button
                  type="button"
                  className="sw-diff-mini-btn"
                  disabled={allChecked || applyPhase === 'applying'}
                  onClick={handleSelectAll}
                >
                  全选
                </button>
                <button
                  type="button"
                  className="sw-diff-mini-btn"
                  disabled={checkedCount === 0 || applyPhase === 'applying'}
                  onClick={handleUnselectAll}
                >
                  全不选
                </button>
                {hasBuildArtifacts && (
                  <button
                    type="button"
                    className="sw-diff-mini-btn"
                    disabled={applyPhase === 'applying'}
                    onClick={handleUncheckBuildArtifacts}
                  >
                    排除构建产物
                  </button>
                )}
              </div>

              {(totalAdditions > 0 || totalDeletions > 0) && (
                <span className="sw-diff-line-totals">
                  <span className="sw-diff-add-num">+{totalAdditions}</span>
                  <span className="sw-diff-del-num">-{totalDeletions}</span>
                </span>
              )}
            </div>

            <div className="sw-diff-file-pills" role="group" aria-label="变更文件筛选">
              <button
                type="button"
                aria-pressed={selectedFile === null}
                className={`sw-diff-file-pill${selectedFile === null ? ' sw-diff-file-pill-active' : ''}`}
                onClick={() => setSelectedFile(null)}
              >
                全部文件
              </button>
              {preview.files.map((f) => {
                const isChecked = checkedFiles.has(f.path)
                return (
                  <div
                    key={`${f.status}:${f.path}`}
                    className={`sw-diff-file-chip${isChecked ? '' : ' sw-diff-file-chip-unchecked'}`}
                  >
                    <input
                      type="checkbox"
                      className="sw-diff-file-checkbox"
                      checked={isChecked}
                      disabled={applyPhase === 'applying' || applyPhase === 'success'}
                      aria-label={`选择合入文件 ${f.path}`}
                      onChange={() => toggleFileChecked(f.path)}
                    />
                    <button
                      type="button"
                      aria-pressed={selectedFile === f.path}
                      className={`sw-diff-file-pill ${FILE_STATUS_CLASS[f.status]}${selectedFile === f.path ? ' sw-diff-file-pill-active' : ''}`}
                      title={`${FILE_STATUS_LABEL[f.status]}：${f.path}`}
                      onClick={() => setSelectedFile((curr) => (curr === f.path ? null : f.path))}
                    >
                      <span className="sw-diff-status-badge">{f.status}</span>
                      <span className="sw-diff-file-name">{shortenPath(f.path)}</span>
                      {f.ownedPathWarning && (
                        <span className="sw-diff-warn-badge sw-pill-scope-warn">超出职责路径</span>
                      )}
                      {f.buildArtifactWarning && (
                        <span className="sw-diff-warn-badge sw-pill-artifact">疑似构建产物</span>
                      )}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Body */}
        <div className="sw-modal-body">
          {loading && (
            <div className="sw-diff-loading" role="status" aria-live="polite">
              <span className="sw-diff-spinner" aria-hidden="true" />
              <span>正在生成 @{workerName} 的工作树变更预览…</span>
            </div>
          )}

          {!loading && preview?.ok && !hasFiles && (
            <div className="sw-diff-empty">
              <strong>暂无未合入的变更</strong>
              <span>该工作树当前与基准提交完全一致，无需合入主工作树。</span>
            </div>
          )}

          {!loading && preview?.ok && preview.stat && parsedFiles.length === 0 && hasFiles && missingDiffMetas.length === 0 && (
            <pre className="sw-diff-stat-block">{preview.stat}</pre>
          )}

          {!loading && missingDiffMetas.map((meta) => {
            const isChecked = checkedFiles.has(meta.path)
            const loadedInfo = loadedFileDiffs[meta.path]
            return (
              <section
                key={`missing:${meta.status}:${meta.path}`}
                className={`sw-diff-card${isChecked ? '' : ' sw-diff-card-unchecked'}`}
                aria-label={`文件差异 ${meta.path}`}
              >
                <header className="sw-diff-card-head">
                  <input
                    type="checkbox"
                    className="sw-diff-file-checkbox"
                    checked={isChecked}
                    disabled={applyPhase === 'applying' || applyPhase === 'success'}
                    aria-label={`选择合入文件 ${meta.path}`}
                    onChange={() => toggleFileChecked(meta.path)}
                  />
                  <span className={`sw-diff-status-badge ${FILE_STATUS_CLASS[meta.status]}`}>
                    {FILE_STATUS_LABEL[meta.status]}
                  </span>
                  <span className="sw-diff-card-path" title={meta.path}>{meta.path}</span>
                  {meta.ownedPathWarning && (
                    <span className="sw-diff-warn-badge sw-pill-scope-warn">超出职责路径</span>
                  )}
                  {meta.buildArtifactWarning && (
                    <span className="sw-diff-warn-badge sw-pill-artifact">疑似构建产物</span>
                  )}
                  <button
                    type="button"
                    className="sw-diff-mini-btn"
                    disabled={Boolean(loadedInfo?.loading)}
                    onClick={() => handleLoadFullDiff(meta.path)}
                  >
                    {loadedInfo?.loading ? '加载中…' : '加载完整 Diff'}
                  </button>
                </header>
                <div className={`sw-diff-truncated-note${loadedInfo?.error ? ' sw-diff-truncated-err' : ''}`}>
                  {loadedInfo?.error || '该文件差异因汇总预览超过 64KiB 上限被截断，点击「加载完整 Diff」按需获取。'}
                </div>
              </section>
            )
          })}

          {!loading && visibleDiffFiles.map((file) => {
            const meta = fileMetaByPath.get(file.path)
            const st = meta?.status
            const isChecked = meta ? checkedFiles.has(file.path) : true
            const loadedInfo = loadedFileDiffs[file.path]
            const canLoadFull = Boolean(meta?.truncated || preview?.truncated) && !loadedInfo?.loadedFull

            return (
              <section
                key={file.id}
                className={`sw-diff-card${isChecked ? '' : ' sw-diff-card-unchecked'}`}
                aria-label={`文件差异 ${file.path}`}
              >
                <header className="sw-diff-card-head">
                  {meta && (
                    <input
                      type="checkbox"
                      className="sw-diff-file-checkbox"
                      checked={isChecked}
                      disabled={applyPhase === 'applying' || applyPhase === 'success'}
                      aria-label={`选择合入文件 ${file.path}`}
                      onChange={() => toggleFileChecked(file.path)}
                    />
                  )}
                  {st && (
                    <span className={`sw-diff-status-badge ${FILE_STATUS_CLASS[st]}`}>
                      {FILE_STATUS_LABEL[st]}
                    </span>
                  )}
                  <span className="sw-diff-card-path" title={file.path}>{file.path}</span>
                  {meta?.ownedPathWarning && (
                    <span className="sw-diff-warn-badge sw-pill-scope-warn">超出职责路径</span>
                  )}
                  {meta?.buildArtifactWarning && (
                    <span className="sw-diff-warn-badge sw-pill-artifact">疑似构建产物</span>
                  )}
                  {canLoadFull && (
                    <button
                      type="button"
                      className="sw-diff-mini-btn"
                      disabled={Boolean(loadedInfo?.loading)}
                      onClick={() => handleLoadFullDiff(file.path)}
                    >
                      {loadedInfo?.loading ? '加载中…' : '加载完整 Diff'}
                    </button>
                  )}
                  {loadedInfo?.loadedFull && (
                    <span className="sw-diff-full-badge">完整 Diff</span>
                  )}
                  <span className="sw-diff-card-stats">
                    {file.additions > 0 && <span className="sw-diff-add-num">+{file.additions}</span>}
                    {file.deletions > 0 && <span className="sw-diff-del-num">-{file.deletions}</span>}
                  </span>
                </header>

                {loadedInfo?.error && (
                  <div className="sw-diff-truncated-note sw-diff-truncated-err" role="alert">
                    {loadedInfo.error}
                  </div>
                )}

                <div className="sw-diff-scroll">
                  <table className="sw-diff-table">
                    <tbody>
                      {file.lines.map((line, idx) => (
                        <tr key={idx} className={`sw-diff-row sw-diff-row-${line.kind}`}>
                          <td className="sw-diff-ln" aria-hidden="true">{line.oldNo ?? ''}</td>
                          <td className="sw-diff-ln" aria-hidden="true">{line.newNo ?? ''}</td>
                          <td className="sw-diff-code">
                            <pre>{line.content || ' '}</pre>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )
          })}

          {!loading && preview?.stat && visibleDiffFiles.length > 0 && (
            <details className="sw-diff-stat-details">
              <summary>查看 diffstat 汇总</summary>
              <pre className="sw-diff-stat-block">{preview.stat}</pre>
            </details>
          )}
        </div>

        {/* Footer */}
        <footer className="sw-modal-foot">
          <div className="sw-modal-foot-left">
            {applyPhase !== 'success' && (
              <label className="sw-modal-skip-verify">
                <input
                  type="checkbox"
                  checked={skipVerify}
                  disabled={applyPhase === 'applying'}
                  onChange={(e) => setSkipVerify(e.target.checked)}
                />
                <span>跳过影子验证直接合入</span>
              </label>
            )}
            <span className="sw-modal-hint">
              {applyPhase === 'success' ? '已安全合入并记录回滚快照 · ' : ''}按 <kbd>Esc</kbd> 关闭
            </span>
          </div>
          <div className="sw-modal-foot-actions">
            {applyPhase === 'success' ? (
              <button
                type="button"
                className="sw-modal-btn sw-modal-btn-primary"
                onClick={onClose}
              >
                完成并关闭
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="sw-modal-btn sw-modal-btn-ghost"
                  disabled={applyPhase === 'applying'}
                  onClick={onClose}
                >
                  取消
                </button>
                {hasConflict && sendBackPhase !== 'sent' && (
                  <button
                    type="button"
                    className="sw-modal-btn sw-modal-btn-warn"
                    disabled={sendBackPhase === 'sending'}
                    onClick={handleSendBackConflict}
                  >
                    {sendBackPhase === 'sending' ? '正在发回…' : `发回 @${workerName} 自动消解冲突`}
                  </button>
                )}
                <button
                  type="button"
                  className="sw-modal-btn sw-modal-btn-primary"
                  disabled={!canConfirmLand}
                  title={
                    hasConflict
                      ? '存在合入冲突，请先发回成员消解冲突'
                      : checkedCount === 0
                        ? '请至少勾选 1 个变更文件'
                        : undefined
                  }
                  onClick={handleConfirmLand}
                >
                  {applyPhase === 'applying' ? (
                    <>
                      <span className="sw-diff-spinner sw-diff-spinner-btn" aria-hidden="true" />
                      <span>{skipVerify ? '正在直接合入…' : '影子验证并合入中…'}</span>
                    </>
                  ) : (
                    <>
                      <MergeIcon />
                      <span>
                        {applyPhase === 'error'
                          ? '重试合入主工作树'
                          : previewFiles.length > 0 && checkedCount < previewFiles.length
                            ? `确认合入所选 (${checkedCount}) 文件`
                            : '确认合入主工作树'}
                      </span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </footer>
      </div>
    </div>
  )

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body)
  }
  return modalNode
}
