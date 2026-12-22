# `dsh-swarm` UI/UX Interaction, Responsive & Accessibility Audit

> 中文版：[ui-ux-polish-audit.zh.md](./ui-ux-polish-audit.zh.md)

This report documents the end-to-end UI/UX interaction ergonomics, narrow/wide responsive layout audit, keyboard & WAI-ARIA accessibility verification, Simplified Chinese microcopy standardization, and automated component test coverage (`16/16` Vitest tests) for `packages/dsh-swarm`.

---

## 1. Audit Scope & Surface Inventory

| Surface / Layer | Source Files | Verified Role in `@deepseek-ai/dsh@0.3.0-rc.4` |
| --- | --- | --- |
| Right-Sidebar 4-Tab Shell | `packages/dsh-swarm/src/client.tsx`, `packages/dsh-swarm/src/style.css` | `蜂群协作` tab (`总览` / `消息板` / `成员与树` / `蜂巢图`), header button (`order: 55`), guide (`order: 56`) |
| Design Tokens & Motion | `packages/dsh-swarm/src/ui/tokens.css` | Native `--dsw-alias-*` Light/Dark token bridge, 6 semantic role palettes, `corner-shape: round`, reduced-motion guards |
| DAG & Axial-Hex Hive | `packages/dsh-swarm/src/ui/HiveDagView.tsx`, `packages/dsh-swarm/src/ui/hive.css` | Kahn topological SVG DAG (`ResizeObserver` auto-fit + drawer) & Axial-Hex Hive (`#seq` replay scrubber + inspector) |
| Progress Screenshot Reel | `packages/dsh-swarm/src/ui/ScreenshotReel.tsx`, `packages/dsh-swarm/src/ui/hive.css` | Filmstrip gallery, Before/After pointer+keyboard compare slider, portaled fullscreen zoom lightbox |
| Native Host Surfaces | `packages/dsh-swarm/src/ui/Surfaces.tsx`, `packages/dsh-swarm/src/ui/surfaces.css` | Composer Dock (`conversation.input.dock`), Inline `/handoff` & `/swarm` cards, Session Activity Island |
| Git Tree Land Diff Modal | `packages/dsh-swarm/src/ui/LandDiffModal.tsx`, `packages/dsh-swarm/src/ui/surfaces.css` | `previewLand` A/M/D/R file filter pills, line-numbered unified diff, pre-check conflict alert, `landWorker` CTA |
| Bilingual Locale & Bundle | `packages/dsh-swarm/locale/zh.json`, `packages/dsh-swarm/locale/en.json`, `packages/dsh-swarm/lib/client.js` | 1:1 zh/en key parity, `window.__ModuleLoader__.load` wrapper, zero `zod` and zero `node:*` runtime leakage |

---

## 2. Issues Caught & Verified Remediations (`UX-1` – `UX-13`)

| ID | Component & Location | Root Cause Caught During Audit | Verified Fix Landed |
| --- | --- | --- | --- |
| `UX-1` | `src/client.tsx:693` | `status === 'idle'` bypassed `if (!state)` and exposed the destructive red `终止` (`cancel`) button on unstarted sessions | Guarded `if (!state \|\| state.status === 'idle')` with `当前会话未启动蜂群协作` and inline refresh error banner |
| `UX-2` | `src/client.tsx:442, 472` | Rapid `sessionId` prop switching retained `fallbackState`/`draft`; hung RPC calls froze `busyKey` indefinitely | Added `[sessionId]` full state reset + `15,000 ms` RPC timeout surfacing `'请求超时，请检查连接后重试。'` |
| `UX-3` | `src/client.tsx:168, 863, 1220` | `MemberState.stopped` used `'已暂停'` (colliding with `HandoffStatus.paused`), English `(Teamwork)` suffix, no IME guard | Standardized `'已停驻'`, pure Chinese `团队任务清单`, `!e.nativeEvent.isComposing` on `Ctrl+Enter`, textarea `aria-label` |
| `UX-4` | `src/ui/hive.css:59, 134` | `.sw-hv-split` used rigid `minmax(300px, 1fr)` and `318px` switcher labels, overflowing `320px` sidebars (`296px` inner width) | Switched to `minmax(min(100%, 360px), 1fr)`, `flex-wrap: wrap`, and concise labels `依赖图` / `蜂巢拓扑` / `双视图` |
| `UX-5` | `src/ui/HiveDagView.tsx:62, 1605, 1690` | Missing roving `tabIndex`/Arrow keys on view `tablist`, `(Tree)`/`(Inherit)` suffixes, self-open `查看会话` on root coordinator | Added `ArrowLeft/Right/Home/End` roving `tabIndex`, `Esc` inspector close, `Git 工作树`/`共享工作区`, root session guard |
| `UX-6` | `src/ui/ScreenshotReel.tsx:200, 605` | Fullscreen lightbox lacked initial focus transfer, leaked `Esc` propagation, and risked sidebar `contain` clipping | Added `closeBtnRef` auto-focus, `e.stopPropagation()` on `Esc`, and SSR-safe `createPortal(..., document.body)` |
| `UX-7` | `src/ui/surfaces.css:10, 294` | Viewport `@media (max-width: 640px)` failed when dual desktop sidebars squeezed center chat column (`~430px`), overlapping `1 阻塞` & `暂停` | Added `container-type: inline-size`, `@container (max-width: 640px)` two-row wrap, and `.sw-dock-main { overflow: hidden }` |
| `UX-8` | `src/ui/LandDiffModal.tsx:348, 609` | File filter pills used `role="tablist"` without Arrow navigation; `Esc` lacked `stopPropagation()`; command card lacked `progressbar` role | Switched file filter pills to `role="group"` + `aria-pressed`, isolated `Esc` propagation, added `role="progressbar"` |
| `UX-9` | `src/ui/tokens.css:239, 475` | Theme `color-scheme` and `prefers-reduced-motion` blocks omitted `.sw-dock-wrap`, `.sw-hv-root`, `.sw-reel-root`, `.sw-reel-lightbox` | Added all live Phase 5 root & portaled selectors plus `.sw-pill.sw-pill-role-*` `(0,2,0)` specificity protection |
| `UX-10` | `src/ui/hive.css:25` | `.sw-reel-root button { color: inherit }` `(0,1,1)` overrode `.sw-reel-tag` `(0,1,0)`, turning `#4 · worker-ui` dark-on-dark in Light mode | Wrapped button/select font resets in zero-specificity `:where(...)` and enforced high-contrast `#f8fafc` scrim badges |
| `UX-11` | `src/client.tsx:393`, `Surfaces.tsx:292` | `useSyncExternalStore` passed `() => null` as `getServerSnapshot`, forcing empty fallback during `renderToStaticMarkup` / SSR | Passed `getSnapshot` as `getServerSnapshot` so initial server/static renders reflect live session projections |
| `UX-12` | `src/ui/Surfaces.tsx:691`, `LandDiffModal.tsx:316` | Failed `SwarmCommandCard` showed `cleanArgs` in red instead of `firstLine` error; `LandDiffModal` delayed `initialPreview` alerts to `useEffect` | Prioritized `firstLine` when `failed === true` and initialized `previewError`/`previewConflict` synchronously in `useState` |
| `UX-13` | `src/client.tsx:1012` | `加载更早消息` waited for `useEffect` when `truncatedBeforeSeq > 0`, causing a 34px frame-1 layout shift (CLS) | Derived initial visibility synchronously from `state.truncatedBeforeSeq > 0` before `olderPosts` pagination |

---

## 3. Responsive, Keyboard/ARIA & Edge-Case Verification Matrix

### 3.1 Narrow (`320px–420px`) vs Wide (`640px+`) Responsive Ergonomics

- **Narrow Right-Sidebar (`320px–380px`)**: `.sw-panel` declares `container-type: inline-size` with `@container (max-width: 380px)` compacting the 4-tab grid (`总览` / `消息板` / `成员与树` / `蜂巢图`) to a single crisp row with `text-overflow: ellipsis` and wrapping header metrics cleanly below action buttons.
- **Squeezed Desktop Center Column (`420px–640px`)**: `.sw-dock-wrap` declares `container-type: inline-size` with `@container (max-width: 640px)` hiding the secondary title/separator and right-aligning action pills on a second row so `阻塞` counters and `暂停` / `继续` buttons never collide.
- **High-Density Rosters & Graphs**: `.sw-quick-mentions` caps height at `54px` (`overflow-y: auto`) so 10–15 active members never crush the message list; `TaskDagPanel` auto-fits `T1..Tn` horizontally via `ResizeObserver`; `shortenPath` and `overflow-wrap: anywhere` contain 260-char Windows paths and 300-char unbroken strings.

### 3.2 Keyboard Navigation, Screen-Reader ARIA & CJK Input

- **WAI-ARIA Tablists & Controls**: Both the 4-tab main navigation (`aria-label="蜂群协作视图"`) and 3-way board filter (`aria-label="公共板筛选模式"`), plus `HiveDagView`'s switcher (`aria-label="可视化视图切换"`), implement `ArrowLeft`, `ArrowRight`, `Home`, `End`, and roving `tabIndex` (`0` / `-1`).
- **Modal & Lightbox Focus Hygiene**: `LandDiffModal` and `ScreenshotReel` lightbox render `role="dialog" aria-modal="true"`, auto-focus their close controls on open, restore prior focus on close, and consume `Escape` with `preventDefault()` + `stopPropagation()`.
- **Chinese IME & Motion Respect**: Human board composer guards `Ctrl+Enter` / `Cmd+Enter` with `!e.nativeEvent.isComposing` for Pinyin IME safety; `prefers-reduced-motion: reduce` disables CSS pulse animations, SVG SMIL `<animateMotion>`, and smooth-scroll jumps.

---

## 4. Automated Test Coverage (`packages/dsh-swarm/test/ui-ux.test.tsx`)

Executed via isolated `env\win\node\node.exe` (`v24.24.0`) with zero external browser dependencies:

1. **Group 1 (`5/5 PASS`)**: `SwarmPanel` empty (`null`) & `idle` safety guards, active `总览` ARIA progressbar & flat `ScreenshotReel`, `paused`/`done`/`cancelled` read-only archive transitions, `消息板` `@mention`/`#seq` tokenizer (email/domain-immune), and 11-member `成员与树` `已停驻` terminology & action guards.
2. **Group 2 (`4/4 PASS`)**: 20-task 5-layer DAG + cyclic dependency fallback + dual-mount unique SVG `<marker>` IDs, 12-member multi-ring Axial-Hex Hive + `#seq` replay range notice, 0/1/4-frame `ScreenshotReel`, and 260-char Windows path / 320-char unbroken token stress across all 4 tabs.
3. **Group 3 (`4/4 PASS`)**: `SwarmDock` zero-footprint idle return & active/paused capsules, `SwarmCommandCard` CLI flag inference & error-first summary, `projectSwarmActivityItems` + defensive `registerSwarmSurfaces` teardown, and `LandDiffModal` + `parseUnifiedDiff` across quoted CJK paths, pre-check merge conflicts (`ok: true, error`), truncation, and fatal errors.
4. **Group 4 (`3/3 PASS`)**: `apply(ctx)` slot wiring & one-shot `handoffId` auto-open, PostCSS AST verification of all 4 CSS files (`0` syntax errors, container queries, `:where()` specificity, CJK `400/500/600` weights, `corner-shape: round`, `prefers-reduced-motion`), 1:1 `locale/{zh,en}.json` parity, and `lib/client.js` zero-`zod` / zero-`node:*` verification.
