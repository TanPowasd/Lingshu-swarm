# `dsh-swarm` UI/UX 交互体验、响应式布局与无障碍审计报告

> English Edition: [ui-ux-polish-audit.md](./ui-ux-polish-audit.md)

本报告记录 `packages/dsh-swarm` 的端到端 UI/UX 交互人体工学、窄栏/宽屏响应式布局审计、键盘与 WAI-ARIA 无障碍验证、纯正简体中文微文案统一规范，以及自动化组件测试套件（`16/16` Vitest 用例）实测结果。

---

## 1. 审计范围与界面挂载清单

| 界面层 / 挂载点 | 源码文件 | 在 `@deepseek-ai/dsh@0.3.0-rc.4` 中的职责 |
| --- | --- | --- |
| 右侧栏 4-Tab 协作外壳 | `packages/dsh-swarm/src/client.tsx`, `packages/dsh-swarm/src/style.css` | `蜂群协作` 面板（`总览` / `消息板` / `成员与树` / `蜂巢图`）、顶栏按钮（`order: 55`）、引导项（`order: 56`） |
| 设计令牌与动效原语 | `packages/dsh-swarm/src/ui/tokens.css` | 原生 `--dsw-alias-*` 深浅主题桥接、6 类语义角色色板、`corner-shape: round`、减动效守卫 |
| 依赖图与蜂巢拓扑 | `packages/dsh-swarm/src/ui/HiveDagView.tsx`, `packages/dsh-swarm/src/ui/hive.css` | Kahn 拓扑分层 SVG 依赖图（`ResizeObserver` 自适应 + 详情抽屉）与六边形蜂巢图（`#seq` 回放 + 成员检视） |
| 验证截图进度胶片 | `packages/dsh-swarm/src/ui/ScreenshotReel.tsx`, `packages/dsh-swarm/src/ui/hive.css` | 胶片缩略图条、指针+键盘前后对比滑块、`createPortal` 全屏放大灯箱 |
| 原生宿主工作区表面 | `packages/dsh-swarm/src/ui/Surfaces.tsx`, `packages/dsh-swarm/src/ui/surfaces.css` | 输入框上方磨砂胶囊（`conversation.input.dock`）、`/handoff` 与 `/swarm` 内联命令卡、会话活动岛 |
| Git 工作树合入预览弹窗 | `packages/dsh-swarm/src/ui/LandDiffModal.tsx`, `packages/dsh-swarm/src/ui/surfaces.css` | `previewLand` 新增/修改/删除/重命名筛选、带行号着色 Diff、预检冲突横幅、`landWorker` 一键合入 |
| 双语词典与客户端产物 | `packages/dsh-swarm/locale/zh.json`, `packages/dsh-swarm/locale/en.json`, `packages/dsh-swarm/lib/client.js` | 中英词典 1:1 键结构对齐、`window.__ModuleLoader__.load` 封装、零 `zod` 与零 `node:*` 运行时泄露 |

---

## 2. 发现缺陷与闭环修复清单（`UX-1` – `UX-13`）

| 编号 | 模块与代码位置 | 审计捕获的根因缺陷 | 已验证落地的修复方案 |
| --- | --- | --- | --- |
| `UX-1` | `src/client.tsx:693` | `status === 'idle'` 绕过 `if (!state)`，在未启动协作的空会话上误渲染活跃面板并暴露红色 `终止` 按钮 | 收紧为 `if (!state \|\| state.status === 'idle')`，展示 `当前会话未启动蜂群协作` 并保留刷新错误横幅 |
| `UX-2` | `src/client.tsx:442, 472` | 快速切换 `sessionId` 残留 `fallbackState`/`draft`；RPC 挂起时 `busyKey` 永久锁死全看板按钮 | 新增 `[sessionId]` 全状态清空与 `15,000 ms` RPC 超时保护，超时弹出 `'请求超时，请检查连接后重试。'` |
| `UX-3` | `src/client.tsx:168, 863, 1220` | `MemberState.stopped` 写作 `'已暂停'`（与会话暂停撞词）、残留 `(Teamwork)` 英文后缀、回车缺输入法守卫 | 统一改为 `'已停驻'`，标题精炼为 `团队任务清单`，`Ctrl+Enter` 增加 `!e.nativeEvent.isComposing` 与 `aria-label` |
| `UX-4` | `src/ui/hive.css:59, 134` | `.sw-hv-split` 硬编码 `minmax(300px, 1fr)` 且切换按钮总宽 `318px`，在 `320px` 窄侧栏（内宽 `296px`）水平溢出 | 改为 `minmax(min(100%, 360px), 1fr)`、`flex-wrap: wrap`，并将标签精炼为纯中文 `依赖图` / `蜂巢拓扑` / `双视图` |
| `UX-5` | `src/ui/HiveDagView.tsx:62, 1605, 1690` | 视图 `tablist` 缺左右方向键漫游 `tabIndex`、残留 `(Tree)`/`(Inherit)`、点击中心协调者误露 `查看会话` | 补齐 `ArrowLeft/Right/Home/End` 漫游焦点与 `Esc` 关检视卡，统一 `Git 工作树`/`共享工作区`，隐藏协调者自跳按钮 |
| `UX-6` | `src/ui/ScreenshotReel.tsx:200, 605` | 全屏灯箱打开未自动聚焦关闭按钮、`Esc` 未阻断冒泡、受侧栏祖先 `contain` 影响存在裁切风险 | 打开时聚焦 `closeBtnRef`、`Esc` 调用 `e.stopPropagation()`，并以 SSR 安全的 `createPortal(..., document.body)` 挂载 |
| `UX-7` | `src/ui/surfaces.css:10, 294` | 桌面双侧栏同时展开时中间对话列缩至 `~430px` 但视口 `> 640px`，`@media` 不触发导致 `1 阻塞` 与 `暂停` 重叠 | 为 `.sw-dock-wrap` 增加 `container-type: inline-size`、`@container (max-width: 640px)` 双行折行及 `overflow: hidden` |
| `UX-8` | `src/ui/LandDiffModal.tsx:348, 609` | 文件筛选胶囊误用无方向键的 `role="tablist"`、`Esc` 未阻断冒泡、命令卡进度条缺 `progressbar` 语义 | 文件筛选改为 `role="group"` + `aria-pressed`，`Esc` 补齐 `stopPropagation()`，进度条补齐 `role="progressbar"` |
| `UX-9` | `src/ui/tokens.css:239, 475` | 主题 `color-scheme` 与 `prefers-reduced-motion` 漏列 `.sw-dock-wrap`、`.sw-hv-root`、`.sw-reel-root`、`.sw-reel-lightbox` | 补齐全部 Phase 5 实际根节点与 Portal 灯箱选择器，并将角色徽章升至 `.sw-pill.sw-pill-role-*` `(0,2,0)` 权重 |
| `UX-10` | `src/ui/hive.css:25` | `.sw-reel-root button { color: inherit }` `(0,1,1)` 压过 `.sw-reel-tag` `(0,1,0)`，浅色模式下 `#4 · worker-ui` 黑字压黑底 | 基础字体继承改用零权重 `:where(...)` 包裹，并为截图浮层角标与翻页按钮显式锁定高对比 `#f8fafc` 前景色 |
| `UX-11` | `src/client.tsx:393`, `Surfaces.tsx:292` | `useSyncExternalStore` 第 3 参数写死 `() => null`，导致 `renderToStaticMarkup` / SSR 首帧恒退回空状态 | 将 `getServerSnapshot` 统一改为 `getSnapshot`，确保静态渲染与首帧直读真实会话投影 |
| `UX-12` | `src/ui/Surfaces.tsx:691`, `LandDiffModal.tsx:316` | `SwarmCommandCard` 失败态误将命令参数标红掩盖真实报错；`LandDiffModal` `initialPreview` 冲突横幅晚一帧渲染 | `failed === true` 时优先展示 `firstLine` 错误摘要；在 `useState` 初始化中同步派生 `previewError`/`previewConflict` |
| `UX-13` | `src/client.tsx:1012` | `truncatedBeforeSeq > 0` 时 `加载更早消息` 依赖 `useEffect` 延迟插入，造成首屏 34px 布局抖动（CLS） | 未分页前直接由 `state.truncatedBeforeSeq > 0` 同步计算可见性，彻底消除首帧按钮插入抖动 |

---

## 3. 响应式布局、键盘无障碍与极端边界验证矩阵

### 3.1 窄侧栏（`320px–420px`）与宽屏（`640px+`）响应式人体工学

- **超窄右侧栏（`320px–380px`）**：`.sw-panel` 启用 `container-type: inline-size` 与 `@container (max-width: 380px)`，4-Tab 导航栏（`总览` / `消息板` / `成员与树` / `蜂巢图`）保持单行等分不折行、不溢出，吸顶指标自动换至操作栏下方。
- **双侧栏挤压下的中间对话列（`420px–640px`）**：`.sw-dock-wrap` 启用 `container-type: inline-size` 与 `@container (max-width: 640px)`，自动隐藏次要标题与孤立分隔点并将操作按钮右对齐至第二行，确保 `阻塞` 计数与 `暂停` / `继续` 零重叠。
- **大规模成员与拓扑图**：`.sw-quick-mentions` 限高 `54px`（`overflow-y: auto`），10–15 名活跃成员下绝不挤压消息流；`TaskDagPanel` 基于 `ResizeObserver` 首屏自动缩放容纳全部节点；`shortenPath` 与 `overflow-wrap: anywhere` 稳妥消化 260 字符 Windows 深层路径与 300 字符无空格长串。

### 3.2 键盘导航、屏幕阅读器 ARIA 与中文输入法（IME）保护

- **WAI-ARIA 标准选项卡**：顶部 4-Tab 主导航（`aria-label="蜂群协作视图"`）、消息板 3 态筛选栏（`aria-label="公共板筛选模式"`）及蜂巢视图切换器（`aria-label="可视化视图切换"`）均完整支持 `ArrowLeft`、`ArrowRight`、`Home`、`End` 与漫游 `tabIndex`（`0` / `-1`）。
- **模态框与全屏灯箱焦点闭环**：`LandDiffModal` 与 `ScreenshotReel` 灯箱均声明 `role="dialog" aria-modal="true"`，打开自动聚焦关闭按钮、关闭归还焦点，且 `Escape` 同时调用 `preventDefault()` 与 `stopPropagation()` 防止误关宿主面板。
- **中文拼音输入法与减动效合规**：公共板输入框 `Ctrl+Enter` / `Cmd+Enter` 校验 `!e.nativeEvent.isComposing` 防止选词误发；`prefers-reduced-motion: reduce` 同步停用 CSS 脉冲动画、SVG SMIL `<animateMotion>` 与平滑滚动跳转。

---

## 4. 自动化组件测试覆盖（`packages/dsh-swarm/test/ui-ux.test.tsx`）

通过隔离环境 `env\win\node\node.exe`（`v24.24.0`）零外部重型浏览器依赖实测验证：

1. **测试组 1（`5/5 PASS`）**：`SwarmPanel` 空快照（`null`）与 `idle` 状态防误触守卫、活跃态 `总览` ARIA 进度条与去套娃 `ScreenshotReel`、`paused`/`done`/`cancelled` 状态按钮显隐与只读归档提示、`消息板` `@mention`/`#seq` 富文本分词（免疫邮箱与域名误匹配），以及 11 成员 `成员与树` 的 `已停驻` 术语与操作守卫。
2. **测试组 2（`4/4 PASS`）**：20 任务 5 层 DAG + 环路依赖安全降级 + 双实例唯一 SVG `<marker>` ID、12 成员双环六边形蜂巢 + `#seq` 截断回放提示、0/1/4 帧 `ScreenshotReel` 胶片与对比模式就绪态，以及 260 字符 Windows 路径与 320 字符无空格长串全 4-Tab 抗压测试。
3. **测试组 3（`4/4 PASS`）**：`SwarmDock` 空闲零占位与活跃/暂停磨砂胶囊、`SwarmCommandCard` 参数模式推断与失败态错误优先展示、`projectSwarmActivityItems` 与防御式 `registerSwarmSurfaces` 幂等销毁，以及 `LandDiffModal` + `parseUnifiedDiff` 针对带空格中文引号路径、预检合并冲突（`ok: true, error`）、超长截断与致命错误的完整交互反馈。
4. **测试组 4（`3/3 PASS`）**：`apply(ctx)` 槽位挂载与单 `handoffId` 一次性自动开栏、全 4 个 CSS 文件 PostCSS AST 校验（`0` 语法错误、容器查询、`:where()` 权重防护、中文 `400/500/600` 标准字重、`corner-shape: round`、`prefers-reduced-motion`）、`locale/{zh,en}.json` 1:1 键值对齐，以及 `lib/client.js` 零 `zod` / 零 `node:*` 纯净度门禁。
