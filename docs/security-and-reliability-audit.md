# Security, Windows Edge-Case & Fault-Injection Audit Report (`dsh-swarm@0.1.0`)

> **Bilingual Counterpart:** Simplified Chinese 1:1 edition at [`docs/security-and-reliability-audit.zh.md`](security-and-reliability-audit.zh.md).
>
> **Verdict:** **PASS — ZERO Open Vulnerabilities (`8/8` Red-Team Findings Remediated & Verified, `14/14` Vitest Security & Chaos Suites Passing, `0` TypeScript Errors, `0` Host Leakage).**

---

## 1. Audit Scope & Threat Model

`packages/dsh-swarm` operates inside a privileged local developer host (`@deepseek-ai/dsh@0.3.0-rc.4`) where multi-agent orchestration bridges browser/RPC controls, HTTP artifact serving, Git worktree subprocesses, filesystem write-scope guards, and durable zstd-compressed JSONL session logs. This red-team audit systematically attacked five trust and reliability boundaries on Windows (`env\win\node\node.exe` `v24.24.0`):

1. **HTTP Artifact Boundary (`/api/dsh-swarm/artifact`):** Authenticating local owners, jailing file reads strictly to the session `cwd` and legitimate child Git worktrees, defeating Windows UNC/NTFS/symlink path confusion, and neutralizing active content inside `.svg` diagrams.
2. **RPC Control Plane (`/dsh-swarm`):** Enforcing `peer.principal.kind === 'owner'` across all 11 RPC endpoints, validating untrusted payloads, bounding memory/disk growth, preventing projection desynchronization, and preserving the root coordinator's `LLMnotBook` model authorization.
3. **Git Worktree & Subprocess Boundary (`src/worktree.ts`):** Eliminating shell interpolation, rejecting flag-like arguments and path-escaping member names, preserving Chinese/Unicode/spaced/binary files byte-for-byte on Windows, and protecting root `node_modules` across live and dangling NTFS directory junctions.
4. **In-Process Write-Scope & Role Lockdown (`installOwnedPathsGuard` & `tools.restrict`):** Defending `inherit`-mode `ownedPaths` against Windows drive-letter casing, extended-length `\\?\` prefixes, dangling symlinks, parser differentials in `apply_patch`, and secondary editor tools (`str_replace_editor`).
5. **Chaos & Crash Resilience (`src/store.ts`, `src/sessions.ts`, `src/board.ts`, `src/index.ts`):** Tolerating corrupted JSONL records without breaking reactive projections, recovering mid-flight worktrees after abrupt host crashes via `/handoff resume`, and serializing concurrent `pause` / `resume` / `cancel` races and worker LLM error storms.

---

## 2. Red-Team Findings Discovered & Remediated (`SEC-1` – `SEC-8`)

All eight vulnerabilities and edge-case defects identified in board audit `#91` were remediated in `packages/dsh-swarm/src/` and verified by deterministic regression tests in [`packages/dsh-swarm/test/security-fault.test.ts`](../packages/dsh-swarm/test/security-fault.test.ts).

| ID | Severity | Affected Module | Vulnerability / Windows Edge Case | Verified Defensive Remediation |
|---|---|---|---|---|
| `SEC-1` | High | `src/protocol.ts` | `READONLY_ROLE_DENY_TOOLS` excluded `'str_replace_editor'`, allowing read-only `verifier`/`critic` agents to mutate files via `create`/`str_replace`/`insert` when `@deepseek-ai/dsh-tool-str-replace-editor` is mounted. | Added `'str_replace_editor'` to `READONLY_ROLE_DENY_TOOLS` alongside `'write'`, `'edit'`, and `'apply_patch'`. |
| `SEC-2` | Medium | `src/store.ts` | Passing `{ limit: NaN }` or non-finite numbers to `getBoardPage` evaluated `Math.max(1, Math.min(NaN, 200))` to `NaN`, causing `Array.prototype.slice(NaN)` to return the entire board history uncapped. | Validated `Number.isFinite` and `Math.trunc` on both `limit` (default `50`, clamped `[1, 200]`) and `beforeSeq` in `store.ts` and `index.ts`. |
| `SEC-3` | High | `src/sessions.ts` | `pauseAllForRoot` awaited `agent.whenIdle()` and then unconditionally wrote `status: 'paused'`, resurrecting a concurrently `'cancelled'` or `'done'` handoff into a zombie paused state. | Re-read projected state after `whenIdle()` and restricted the `'paused'` roster write strictly to `state.status === 'active'`. |
| `SEC-4` | Critical | `src/index.ts` | `/api/dsh-swarm/artifact`: (a) Win32 UNC paths (`\\host\share\...`) reached `existsSync()` before jail checks, triggering synchronous kernel SMB timeouts/outbound probes; (b) NTFS Alternate Data Streams (`secret.env:leak.png`) passed `.png` extension filtering; (c) intra-workspace symlinks (`leak.png -> .env`) bypassed pre-`realpathSync` extension checks; (d) unvalidated roster `workspacePath` entries were trusted as candidate roots. | Added pre-I/O `isUnsafeRawPath` blocking `\0`, UNC/device prefixes (`\\`, `//`), and NTFS ADS colons; constrained `m.workspacePath` roots inside `rootCwd`; enforced lexical jail checks before `existsSync()`; re-verified `Object.hasOwn(ARTIFACT_MIME, realExt)` after `realpathSync.native()`; added `; sandbox` to SVG CSP. |
| `SEC-5` | High | `src/index.ts`, `src/board.ts` | `/dsh-swarm` RPC: missing/non-string `sessionId` or `workerName` threw `TypeError` (`INTERNAL`); oversized `postHumanMessage` lacked length caps; `channel: ""` bypassed `?? DEFAULT_CHANNEL` and failed `boardRecordSchema` (`min(1)`), silently dropping posts from projection and desyncing `boardHeadSeq`. | Added runtime validators (`sessionId <= 256`, `workerName <= 64`, `text <= 32768`, `reason/note <= 4096`), rejected `origin !== undefined` side sessions on root mutations, and normalized blank channels to `'main'`. |
| `SEC-6` | Critical | `src/worktree.ts` | (a) `createTree` lacked member-name path validation and `collectWorktreeChanges` passed unvalidated `explicitBaseSha` to `git diff`; (b) Windows Git `core.quotepath=true` corrupted Chinese/Unicode filenames into octal escapes (`"\344\270..."`) in `previewLand` and `landTree`; (c) broken/dangling Windows NTFS junctions had `existsSync() === false` while `lstatSync().isSymbolicLink() === true`, leaving orphaned reparse points or risking traversal if unlinking failed. | Enforced `assertSafeWorktreeName`, `/^[0-9a-f]{40,64}$/i` `baseSha` validation, and `worktreesDir` containment in `removeTree`; passed `-c core.quotepath=false` and `-z` NUL-delimited parsing; used `lstatExists`, `unlinkSync` + `rmdirSync` fallback, and hard abort if a `node_modules` junction remains attached. |
| `SEC-7` | Critical | `src/worktree.ts` | `installOwnedPathsGuard` had three bypasses: (a) `@deepseek-ai/dsh-fs-patch` trims leading whitespace on headers (`"   *** Add File: ../escape.ts"`), whereas `extractApplyPatchPaths` anchored `^\*\*\*` and failed open on `targets.length === 0`; (b) `canonicalizeTargetPath` used `existsSync(cursor)`, returning `false` on dangling symlinks (`src/owned/dangling.ts -> outside/new.ts`) and permitting out-of-workspace file creation; (c) `str_replace_editor` mutations and NTFS ADS colons were unguarded. | Matched leading whitespace in `extractApplyPatchPaths`, guarded non-`view` `str_replace_editor` calls, enforced **fail-closed** denial whenever `targets.length === 0`, resolved dangling symlinks recursively via `lstatSync` + `readlinkSync` (`MAX_SYMLINK_DEPTH = 16`), and blocked UNC/ADS/NUL targets. |
| `SEC-8` | High | `src/index.ts`, `src/board.ts`, `src/tools.ts` | Overlapping `pause`/`resume`/`cancel` calls could interleave; `board.postMessage` could wake workers on inactive (`paused`/`cancelled`/`done`) handoffs; simultaneous worker LLM failures could flood `[blocked]` board posts; `swarm{action:'add', n}` lacked an upper shard bound. | Added per-session `withLifecycleLock` serialization and immediate scope detach on `cancel`; gated worker wakeups on `latestState.status === 'active'`; throttled `onWorkerError` diagnostics (`2000 ms` per worker); capped `add` shards to `1..16`. |

---

## 3. Defense-in-Depth Architecture Summary

### 3.1 Artifact HTTP Jail & Content Hardening (`GET /api/dsh-swarm/artifact`)
- **Two-Stage Principal Gate:** Registered with `WebServer` `auth: 'required'` and an explicit handler check `peer?.principal?.kind === 'owner'` (`403 FORBIDDEN` on `guest`, `anonymous`, or missing principals; `405` on non-`GET`/`HEAD` verbs).
- **Pre-I/O Windows Syntax Sanitization:** Rejects NUL bytes, UNC/device roots (`\\`, `//`, `\\?\UNC\`, `\\.\`), and NTFS Alternate Data Stream colons before any filesystem syscall runs—reducing Windows UNC rejection latency from `> 70,000 ms` (SMB timeout) to `< 1 ms`.
- **Dual Lexical + Canonical Containment:** Confines candidate roots to `resolve(rootCwd)` and child worktrees proven inside `rootCwd`, checks lexical containment prior to `existsSync`, resolves canonical paths via `fs.realpathSync.native()`, blocks `/.git/` and `/.dsh-swarm/.wt-untracked-*`, and re-checks the resolved file extension against `Object.hasOwn(ARTIFACT_MIME, realExt)`.
- **Active-Content Neutralization:** Emits `X-Content-Type-Options: nosniff` and `Cache-Control: no-store` on all responses, plus `Content-Security-Policy: default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; sandbox` on `.svg` responses.

### 3.2 Git Subprocess, Windows Unicode & NTFS Junction Safety (`src/worktree.ts`)
- **Zero Shell Interpolation:** Static scan across all production `.ts`/`.tsx` files confirms zero `child_process.exec`, `execSync`, `shell: true`, `eval`, or `new Function`; all Git invocations use `execFile('git', ['-c', 'core.quotepath=false', ...])` with `windowsHide: true` and `--` pathspec terminators where applicable.
- **Per-Repository Mutex & Non-Destructive Snapshots:** `withRepoLock(rootCwd)` serializes concurrent `createTree`, `previewLand`, `landTree`, `removeTree`, and `pruneOrphanedTrees` calls; dirty tracked edits are snapshotted via `git stash create` with bounded `index.lock` retries and safe `inherit` fallback rather than silent data loss.
- **Junction-First Teardown Invariant:** `unlinkNodeModulesLink` inspects via `lstatSync` (catching both live and broken/dangling Windows junctions), unlinks via `unlinkSync` / `rmdirSync`, and throws if the reparse point still exists so `git worktree remove --force` and `rmSync(..., { recursive: true })` never traverse into root `node_modules`.

---

## 4. Red-Team & Fault-Injection Verification Matrix (`14/14` Passed)

Executed via isolated Windows Node (`env\win\node\node.exe` `v24.24.0`, `vitest run test/security-fault.test.ts` -> **`14/14` passed in `11.33s`, `exit=0`**):

| Test ID | Audit Surface & Attack / Fault Vector Exercised | Outcome |
|---|---|---|
| `1.1` | `/api/dsh-swarm/artifact`: `auth: 'required'`, non-owner rejection (`403`), `POST`/`PUT`/`DELETE` (`405`), `GET` & zero-body `HEAD` (`nosniff`, `no-store`). | PASS |
| `1.2` | `/api/dsh-swarm/artifact`: `../` & `..\` traversal, raw `%2e%2e`/`%5c`/`%00`, Win32 UNC (`\\localhost\c$`, `\\127.0.0.1\share`, `\\?\UNC\...`), and live NTFS ADS (`shot.png:evil`, `secret.env:leak.png`). | PASS |
| `1.3` | `/api/dsh-swarm/artifact`: external directory junction escape, intra-workspace symlink extension bypass (`leak-env.png -> .env`), forged roster `workspacePath`, and `.git/` isolation. | PASS |
| `1.4` | `/api/dsh-swarm/artifact`: `.env`/`.json`/`.ts`/manifest rejection (`403`), active worker worktree image serving (`200`), and SVG `script-src 'none'` CSP + `nosniff`. | PASS |
| `2.1` | `/dsh-swarm` RPC: `FORBIDDEN` enforced across all 11 methods (`getState`, `pause`, `resume`, `cancel`, `postHumanMessage`, `previewLand`, `exportReport`, `landWorker`, `boostWorker`, `killWorker`, `getBoardPage`) for non-owner principals. | PASS |
| `2.2` | `/dsh-swarm` RPC fuzzing: null/primitive/missing fields, `> 32 KiB` message DoS, blank text, `channel: ""` projection sync, `NaN` pagination cap (`<= 200`), prototype-pollution keys (`__proto__`, `constructor`), side-session rejection, and root coordinator model lock. | PASS |
| `3.1` | Static `src/**` audit (`0` `shell: true`/`exec`/`eval`), malicious `createTree` names (`../pwn`, `--delete`, `bad;name`), `--output=...` `baseSha` injection block, and `removeTree` sandbox containment. | PASS |
| `3.2` | Real Windows Git worktree round-trip with Chinese/Unicode filenames, spaces, nested untracked directories, and binary PNGs containing NUL/high bytes (SHA-256 verified, zero octal quoting). | PASS |
| `3.3` | Root `node_modules` canary survival across live NTFS junctions, broken/dangling worktree `node_modules` junctions, and orphaned dangling worktree junctions (`pruneOrphanedTrees`). | PASS |
| `4.1` | `installOwnedPathsGuard`: Windows drive-letter case (`F:\` vs `f:/`), `\\?\` & `//?/` prefixes, `..` traversal, UNC, NTFS ADS, NUL bytes, live junctions, and **dangling-symlink file-creation escape**. | PASS |
| `4.2` | `installOwnedPathsGuard` & role deny-lists: leading-whitespace `apply_patch` headers (`"   *** Add File: ../escape.ts"`), `Move to` escape, multi-hunk smuggling, fail-closed empty patches, and `str_replace_editor` mutation guard. | PASS |
| `5.1` | Corrupted, truncated, wrong-version, negative-`seq`, and `__proto__` JSONL plugin records folded with strict `Object.is` reference stability and clean historical recovery across `215` posts. | PASS |
| `5.2` | Mid-handoff simulated process crash (`ctx.fiber.dispose()` with unlanded Git worktree edits) -> fresh Cordis host reload -> auto-reconcile to `paused`/`stopped` -> `/handoff resume` -> cold-resumed worker + full worktree `land` -> `done`. | PASS |
| `5.3` | Rapid concurrent `pause` + `resume` + `pause` + `cancel` race on held workers (deterministic terminal `'cancelled'`, `0` post-cancel wakeups), simultaneous 3-worker HTTP `502` LLM exception storm, and `n: 20 > 16` shard cap rejection. | PASS |

---

## 5. Isolation & File Hygiene Proof

- **Ephemeral Sandbox Discipline:** Every test in [`packages/dsh-swarm/test/security-fault.test.ts`](../packages/dsh-swarm/test/security-fault.test.ts) operates exclusively inside `os.tmpdir()` (`dsh-sec-*`) and unlinks all NTFS reparse points prior to recursive cleanup in `finally`.
- **Zero Host or Shared-Sandbox Mutation:** `C:\Users\TanPowasd\.dsh`, `C:\Users\TanPowasd\.agents`, and `env\win\sandbox-home` were untouched throughout auditing and test execution.
- **Strict UTF-8 LF Encoding:** `packages/dsh-swarm/test/security-fault.test.ts` and both bilingual audit reports are verified UTF-8 without BOM with Unix LF line endings (`CR=0, BOM=False, endsLF=True`).
