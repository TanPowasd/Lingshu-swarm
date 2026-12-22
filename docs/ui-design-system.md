# `dsh-swarm` UI Design System

> 中文版：[ui-design-system.zh.md](./ui-design-system.zh.md)

This document defines the visual language, token architecture, multi-surface layout grid, interaction states, accessibility standards, and zero-clutter rules for `dsh-swarm`'s Chinese-first native Web UI inside `@deepseek-ai/dsh@0.3.0-rc.4`.

---

## 1. Visual Philosophy & Native DSH Integration

`dsh-swarm` is designed to feel like a first-party capability shipped directly inside DeepSeek Shell (`dsh`), rather than a foreign widget pasted into a sidebar:

1. **Quiet Neutral Chrome, Purposeful Semantic Color**: Panels, cards, hairlines, and segmented rails remain calm neutral tones derived directly from DSH's bluish-neutral scale. Color is reserved strictly for meaning: member roles, live execution states, `Boost` escalation, merge diffs, and warnings.
2. **Real-Time Host Theme Inheritance (`body` / `body[data-ds-dark-theme]`)**:
   - `@deepseek-ai/dsh-client-ui-theme` declares `--dsw-alias-*` tokens on `body` (Light) and `body[data-ds-dark-theme]` (Dark), while `ThemePresenter` projects `color-scheme`, user font sizes, font families, and custom theme overrides onto `body`.
   - `packages/dsh-swarm/src/ui/tokens.css` binds every `--sw-*` token on `body` and `.sw-scope` using `var(--dsw-..., light-dark(...))`, plus explicit `body[data-ds-dark-theme]` `color-scheme` guards so both live DSH themes (Light, Dark, System, and custom themes) and standalone preview harnesses resolve identically.
3. **DSH Corner Curvature Compatibility (`corner-shape: round`)**:
   - DSH globally enables `corner-shape: superellipse(1.5)` on `*`. Every circular dot (`border-radius: 50%`) and full capsule (`border-radius: 999px`) inside `dsh-swarm` pairs `corner-shape: round` (or reuses `.sw-circle` / `.sw-round`) so indicators never deform into squircles.
4. **Zero Namespace Collision**:
   - All CSS custom properties use `--sw-*`, all classes use `.sw-*`, and all keyframes use `sw-*`.
   - Zero bare global element resets exist in any stylesheet, guaranteeing 0 interference with DSH (`--dsw-*` / `--dsh-*`) or `LLMnotBook` (`ln-*`).

---

## 2. Modular Stylesheet Pipeline

`packages/dsh-swarm/scripts/build.mjs` concatenates stylesheets in deterministic specificity order into the browser module's `meta().stylesheets['dsh-swarm.css']` factory:

| Order | File | Owner | Responsibility |
| --- | --- | --- | --- |
| 1 | `src/ui/tokens.css` | Design System | `--sw-*` tokens, Light/Dark guards, `sw-*` keyframes, `.sw-dot` / `.sw-glass` / `.sw-pill-role-*` primitives, `prefers-reduced-motion` |
| 2 | `src/style.css` | Right-Sidebar Shell | 4-tab layout, sticky header, board feed, member cards, composer footer, responsive rules |
| 3 | `src/ui/hive.css` | Hive & Reel | SVG Teamwork DAG (`.sw-dag-*`), Axial-Hex Hive topology (`.sw-hive-*`), Before/After Screenshot Reel & lightbox (`.sw-reel-*`) |
| 4 | `src/ui/surfaces.css` | Native DSH Surfaces | Frosted Composer Dock (`.sw-dock-*`), Inline Command Card (`.sw-cmd-*`), Activity Island (`.sw-activity-*`), `LandDiffModal` (`.sw-modal-*` / `.sw-diff-*`) |

---

## 3. Token Architecture (`packages/dsh-swarm/src/ui/tokens.css`)

### 3.1 Surfaces, Borders & Elevation

| Token | Host Binding / Fallback | Intended Role |
| --- | --- | --- |
| `--sw-bg` | `--dsw-alias-bg-base` (`#ffffff` / `#151517`) | Primary canvas background |
| `--sw-bg-sidebar` | `--dsw-specific-sidebar-fill` (`#f9fafb` / `#1b1b1c`) | Right-sidebar shell background |
| `--sw-bg-subtle` | `--dsw-alias-bg-module-platform` (`#f4f5f7` / `#252629`) | Segmented tab track, recessed wells, neutral chips |
| `--sw-bg-card` | `--dsw-alias-card-fill` (`#fafafa` / `#202124`) | Task cards, member rows, board messages |
| `--sw-bg-elevated` | `--dsw-alias-bg-layer-2` (`#ffffff` / `#2c2c2e`) | Dialogs, drawers, floating cards |
| `--sw-bg-glass` + `--sw-backdrop-glass` | `--dsw-specific-menu` + `--dsw-menu-backdrop-filter` | Frosted glass Composer Dock (matches `GoalBar`) |
| `--sw-bg-code` | `--dsw-alias-markdown-code-block` | Unified diff & command output surfaces |
| `--sw-border-subtle` / `--sw-border` / `--sw-border-strong` | `--dsw-alias-border-l1/l2/l3` | Hairline dividers, card borders, emphasized edges |
| `--sw-shadow-panel` / `--sw-shadow-modal` | `--dsw-elevation-panel` / `--dsw-elevation-prominent` | Native 0.5px stroke + soft ambient elevation |

### 3.2 Semantic Status & Role Palettes (WCAG AA+ Verified)

| Semantic Group | Light Value | Dark Value | Tokens | Usage |
| --- | --- | --- | --- | --- |
| Primary Accent | `#3b6fe0` (`--dsw-alias-state-business-primary`) | `#7aaaff` | `--sw-accent`, `-soft`, `-border` | Active focus, links, `#seq` refs, in-progress tasks |
| Success / Healthy | `#15803d` (dot `#16a34a`) | `#4ed17e` | `--sw-ok`, `--sw-ok-dot`, `-soft`, `-border` | Verified done, landed worktree, live working dot |
| Warning / Attention | `#b45309` (dot `#d97706`) | `#f7b749` | `--sw-warn`, `--sw-warn-dot`, `-soft`, `-border` | Paused state, stalled swarm, waiting dependencies |
| Danger / Conflict | `#c81e1e` (dot `#dc2626`) | `#f87171` | `--sw-danger`, `--sw-danger-dot`, `-soft`, `-border` | Blocked tasks, merge conflicts, cancel/kill actions |
| Boost Escalation | `#6d28d9` + `#c27803` sheen | `#b794ff` + `#fbbf24` | `--sw-boost`, `--sw-boost-amber`, `--sw-boost-gradient` | `Boost` mode/tier badges, verifying status, critic escalation |
| **Role: 协调者 (`coordinator`)** | `#a16207` / fill `#d99b1e` | `#f5c04f` / fill `#e5ad3b` | `--sw-role-coord*`, `.sw-pill-role-coordinator` | Center Hive hex, root coordinator pills |
| **Role: 执行者 (`worker`)** | `#1d5ed8` / fill `#3b82f6` | `#78aeff` / fill `#60a5fa` | `--sw-role-worker*`, `.sw-pill-role-worker` | Vertical-slice worker hexes & badges |
| **Role: 验证者 (`verifier`)** | `#15803d` / fill `#16a34a` | `#4ed17e` / fill `#4ade80` | `--sw-role-verifier*`, `.sw-pill-role-verifier` | Read-only verifier hexes & PASS badges |
| **Role: 攻坚专家 (`critic`)** | `#6d28d9` / fill `#7c3aed` | `#b794ff` / fill `#a78bfa` | `--sw-role-critic*`, `.sw-pill-role-critic` | Forked Boost critic hexes & badges |
| **Role: 人工 (`human`)** | `#0e7490` | `#5eead4` | `--sw-role-human*`, `.sw-pill-role-human` | User board interjections |
| **Role: 系统 (`system`)** | `--sw-fg-muted` | `--sw-fg-muted` | `--sw-role-system*`, `.sw-pill-role-system` | Watchdog & lifecycle notices |

### 3.3 Unified Diff Tokens

`LandDiffModal` consumes `--sw-diff-add-{bg,gutter,fg}`, `--sw-diff-del-{bg,gutter,fg}`, and `--sw-diff-hunk-{bg,fg}`, bound directly to DSH's `--dsw-alias-file-diff-*` tokens so code diffs look identical to DSH's native changed-files viewer.

### 3.4 Chinese-First Typography, Spacing & Radii

- **Sans stack (`--sw-font-sans`)**: Inherits `--dsw-font-family`, falling back to `'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Noto Sans SC', 'Hiragino Sans GB', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`.
- **Mono stack (`--sw-font-mono`)**: Inherits `--ds-font-family-code`, deliberately omitting a bare `monospace` tail so Windows CJK glyphs never degrade to SimSun.
- **Weight discipline**: Strictly `400` (`--sw-weight-normal`), `500` (`--sw-weight-medium`), and `600` (`--sw-weight-semibold`) — avoiding non-standard `550`/`650` weights that snap inconsistently on Windows DirectWrite.
- **Tabular numerals**: All counts, `#seq` badges, percentages, timestamps, and metrics apply `font-variant-numeric: tabular-nums` (`.sw-tabular`).
- **Scale**: Type `11 / 12 / 13 / 14 / 15px` (`--sw-text-2xs`..`lg`); Spacing `4 / 8 / 12 / 16 / 20 / 24px` (`--sw-space-1`..`6`); Radii `4 / 8 / 12 / 16 / 20 / 999px` matching `--dsw-radius-*`.

---

## 4. Multi-Surface Architecture & Layout Grid

### 4.1 Right-Sidebar Tab (`蜂群协作`, 4-Tab Shell)

Optimized for both narrow panes (`320px–420px`) and wide/fullscreen panes (`640px+`):

1. **Compact Sticky Header**: Single-line ellipsized handoff title, status + mode pill pair, 4px progress bar (`done/total` with `tabular-nums`), and minimal action bar (`暂停` / `继续` / `终止` / `导出` / `刷新`).
2. **4-Tab Segmented Navigation** (modeled after DSH `SegmentedTabs`):
   - **`总览` (Overview)**: Objective card, live active-task summary, compact Teamwork plan checklist, and `ScreenshotReel` strip (shown only when UI screenshots exist).
   - **`消息板` (Board)**: Filter tabs (`全部` / `关键里程碑` / `仅看某成员`), `#seq` bidirectional jump links with flash highlight, `@mention` pills, pagination (`加载更早消息`), and docked Human Composer (`Ctrl+Enter` to post).
   - **`成员与树` (Members & Trees)**: Grouped active vs. retired roster cards showing role badge, live pulsing dot, model tier (`Boost`), Git worktree path, and actions (`查看会话` / `预览并合入` / `升档 Boost` / `终止`).
   - **`蜂巢图` (DAG & Hive)**: `HiveDagView` with segmented toggle between **依赖图 (SVG DAG)**, **蜂巢拓扑 (Interactive Axial-Hex Hive)**, and **双视图 (Split)** with `#1..#headSeq` timeline replay scrubber and node inspection drawer.

### 4.2 Native DSH Surfaces

- **Composer Dock (`conversation.input.dock`, `order: 20`)**: Single-line `36px` frosted glass capsule (`.sw-glass`, `border-radius: var(--sw-radius-md)`) matching `GoalBar.module.css`. Displays live status dot, mode pill, task fraction, active worker count, and quick `暂停`/`继续` + `打开协作面板` buttons. **Returns `null` when idle** so normal chats remain 100% untouched.
- **Inline Command Card (`conversation.chat.commandview`, keys `handoff` & `swarm`)**: Compact structured card in chat history showing command pill, mode/status, first-line summary, collapsible detail log, and one-click `打开协作面板`.
- **Session Activity Island (`sessionPanelActivities`, `id: 'dsh-swarm'`, `order: 240`, `showOnIsland: true`)**: Surfaces live swarm progress inside DSH's floating session panel and Activity Island when active.
- **Git Tree `LandDiffModal`**: Centered DSH-geometry modal (`border-radius: var(--sw-radius-xl)`, `--sw-shadow-modal`), showing added/modified/deleted file pills, syntax-tinted unified diff, non-destructive conflict warning (preserving the worker tree on conflict), and one-click `确认合入主工作树`.

---

## 5. Interaction States & Accessibility

| Surface / Control | Keyboard & ARIA Contract | Visual State Behavior |
| --- | --- | --- |
| 4-Tab Nav & Board Filter Tabs | `role="tablist"` / `role="tab"`, `aria-selected`, `ArrowLeft`/`ArrowRight`/`Home`/`End` | Instant active pill highlight (`--sw-dur-fast`), visible `--sw-focus-ring` on keyboard focus only |
| `LandDiffModal` & `ScreenshotReel` Lightbox | `role="dialog"`, `aria-modal="true"`, `Esc` closes, backdrop click closes | Smooth `sw-fade-in` / `sw-rise-in`, dark photo mask `--sw-bg-mask-photo` for screenshots |
| Human Board Composer | `Ctrl+Enter` / `Cmd+Enter` submits; `@member` quick chips insert mention & focus textarea | Disabled button at 0.45 opacity while empty or RPC in flight; inline Chinese status/error banner |
| Live Working Indicators & Active Hive Edges | `aria-label` in Simplified Chinese on status dots and SVG nodes | Expanding pulse ring (`sw-pulse-ring`) and flowing edge dashes (`sw-edge-flow`) |
| Reduced Motion | `@media (prefers-reduced-motion: reduce)` | All `sw-*` animations and transitions collapse to instant state changes; pulse rings hide cleanly |
| Narrow Sidebar (`320px`) | Zero horizontal scrollbar overflow | `min-width: 0` on flex children, `overflow-wrap: anywhere` on paths/text, wrapping action chips |

---

## 6. Zero-Clutter Rules & Chinese Microcopy Standards

### Zero-Clutter Rules
1. **Zero presence when idle**: Composer Dock and Activity Island render nothing when no handoff is active; the right-sidebar tab shows one serene Chinese empty card with `/handoff` and `/swarm` hints.
2. **Progressive disclosure**: Secondary details (acceptance criteria, full worktree paths, retired/killed members, raw command output, diff hunks) stay collapsed or inside drawers/modals until requested.
3. **Never silent failure**: Every RPC action (`pause`, `resume`, `cancel`, `postHumanMessage`, `previewLand`, `landWorker`, `boostWorker`, `killWorker`) shows an inline Chinese error or confirmation banner — never swallowing failures silently.
4. **Zero polling**: All live updates flow reactively through `dshSwarm` `SessionProjection`; no timer loops or spinning redraws.

### Canonical Simplified Chinese Microcopy

| Category | Exact Labels |
| --- | --- |
| Handoff Status | `空闲` · `执行中` · `已暂停` · `已完成` · `已终止` |
| Handoff Mode | `Swarm 蜂群` · `Boost 攻坚` · `Teamwork 团队` · `Fast 极速` |
| Task Status | `待办` · `进行中` · `验收中` · `已完成` · `阻塞` |
| Member Role | `协调者` · `执行者` · `验证者` · `攻坚专家` · `人工` · `系统` |
| Member State | `工作中` · `休眠等待` · `已停驻` · `已终止` |
| Sidebar 4 Tabs | `总览` · `消息板` · `成员与树` · `蜂巢图` |
| Primary Actions | `打开协作面板` · `预览并合入` · `确认合入主工作树` · `升档 Boost` · `查看会话` · `暂停` · `继续` · `终止` |
