# `dsh-swarm` UI 设计系统规范

> English Edition: [ui-design-system.md](./ui-design-system.md)

本文档定义 `dsh-swarm` 中文优先原生 Web UI 在 `@deepseek-ai/dsh@0.3.0-rc.4` 中的视觉语言、令牌体系、多入口布局栅格、交互状态、无障碍标准与零杂乱设计守则。

---

## 1. 视觉哲学与 DSH 原生融合

`dsh-swarm` 的视觉目标是成为 DeepSeek Shell（`dsh`）的一等原生能力，而非外挂拼贴面板：

1. **静谧中性框架，克制彩色点睛**：面板背景、卡片、发丝分割线与分段导航槽严格沿用 DSH 偏蓝中性灰阶；彩色仅用于承载明确语义——成员角色、实时运行状态、`Boost` 升档、合入 Diff 与异常告警。
2. **宿主主题实时继承（`body` / `body[data-ds-dark-theme]`）**：
   - `@deepseek-ai/dsh-client-ui-theme` 将 `--dsw-alias-*` 声明在 `body`（浅色）与 `body[data-ds-dark-theme]`（深色）上，`ThemePresenter` 同步写入 `color-scheme`、用户字号、字体族与自定义主题覆写。
   - `packages/dsh-swarm/src/ui/tokens.css` 将全部 `--sw-*` 绑定到 `body` 与 `.sw-scope`，以 `var(--dsw-..., light-dark(...))` 实时继承宿主色板，并附加 `body[data-ds-dark-theme]` 的 `color-scheme` 守卫，确保浅色、深色、跟随系统、自定义主题及独立预览环境一致精准。
3. **DSH 超椭圆圆角兼容（`corner-shape: round`）**：
   - DSH 全局为 `*` 开启了 `corner-shape: superellipse(1.5)`。所有圆形状态点（`border-radius: 50%`）与全胶囊徽章（`border-radius: 999px`）均须配套 `corner-shape: round`（或复用 `.sw-circle` / `.sw-round`），避免圆点被拉方。
4. **零命名空间碰撞**：
   - 所有 CSS 变量严格以 `--sw-*` 命名，所有类名以 `.sw-*` 命名，所有动画关键帧以 `sw-*` 命名。
   - 严禁编写无作用域全局标签重置规则，与 DSH（`--dsw-*` / `--dsh-*`）及 `LLMnotBook`（`ln-*`）保持 0 冲突。

---

## 2. 模块化样式打包管线

`packages/dsh-swarm/scripts/build.mjs` 按确定性层叠顺序拼接模块化 CSS，注入浏览器模块的 `meta().stylesheets['dsh-swarm.css']` 工厂函数：

| 顺序 | 文件 | 职责域 | 核心内容 |
| --- | --- | --- | --- |
| 1 | `src/ui/tokens.css` | 设计令牌层 | `--sw-*` 变量、深浅色守卫、`sw-*` 关键帧、`.sw-dot` / `.sw-glass` / `.sw-pill-role-*` 原语、`prefers-reduced-motion` |
| 2 | `src/style.css` | 右侧栏外壳层 | 4-Tab 面板框架、吸顶头、消息板、成员卡、底部人工发言框、窄/宽屏响应式规则 |
| 3 | `src/ui/hive.css` | 蜂巢与对比层 | Teamwork 任务依赖图（`.sw-dag-*`）、六边形蜂巢拓扑（`.sw-hive-*`）、前后对比截图条与灯箱（`.sw-reel-*`） |
| 4 | `src/ui/surfaces.css` | 原生集成层 | 磨砂 Composer Dock（`.sw-dock-*`）、内联命令卡（`.sw-cmd-*`）、活动岛（`.sw-activity-*`）、合入 Diff 弹窗（`.sw-modal-*` / `.sw-diff-*`） |

---

## 3. 设计令牌体系（`packages/dsh-swarm/src/ui/tokens.css`）

### 3.1 表面层级、边框与阴影

| 令牌 | 宿主映射 / 兜底色 | 设计用途 |
| --- | --- | --- |
| `--sw-bg` | `--dsw-alias-bg-base`（`#ffffff` / `#151517`） | 主画布底色 |
| `--sw-bg-sidebar` | `--dsw-specific-sidebar-fill`（`#f9fafb` / `#1b1b1c`） | 右侧栏外壳底色 |
| `--sw-bg-subtle` | `--dsw-alias-bg-module-platform`（`#f4f5f7` / `#252629`） | 分段标签槽、内凹容器、中性微胶囊 |
| `--sw-bg-card` | `--dsw-alias-card-fill`（`#fafafa` / `#202124`） | 任务卡片、成员卡片、公共板消息卡 |
| `--sw-bg-elevated` | `--dsw-alias-bg-layer-2`（`#ffffff` / `#2c2c2e`） | 弹窗、抽屉详情、悬浮卡片 |
| `--sw-bg-glass` + `--sw-backdrop-glass` | `--dsw-specific-menu` + `--dsw-menu-backdrop-filter` | 悬浮毛玻璃 Composer Dock（对齐 `GoalBar`） |
| `--sw-bg-code` | `--dsw-alias-markdown-code-block` | Unified Diff 与命令日志底色 |
| `--sw-border-subtle` / `--sw-border` / `--sw-border-strong` | `--dsw-alias-border-l1/l2/l3` | 发丝分割线、卡片边框、强调边框 |
| `--sw-shadow-panel` / `--sw-shadow-modal` | `--dsw-elevation-panel` / `--dsw-elevation-prominent` | 原生 0.5px 描边 + 柔光浮层阴影 |

### 3.2 语义状态与角色色板（浅/深色双过 WCAG AA+）

| 语义类别 | 浅色值 | 深色值 | 令牌 | 使用场景 |
| --- | --- | --- | --- | --- |
| 主交互强调 | `#3b6fe0`（`--dsw-alias-state-business-primary`） | `#7aaaff` | `--sw-accent`, `-soft`, `-border` | 焦点环、链接、`#seq` 跳转、进行中任务 |
| 成功 / 健康运行 | `#15803d`（圆点 `#16a34a`） | `#4ed17e` | `--sw-ok`, `--sw-ok-dot`, `-soft`, `-border` | 验收通过、已合入、运行中脉冲绿点 |
| 警告 / 需关注 | `#b45309`（圆点 `#d97706`） | `#f7b749` | `--sw-warn`, `--sw-warn-dot`, `-soft`, `-border` | 已暂停、停滞告警、前置等待 |
| 危险 / 冲突 | `#c81e1e`（圆点 `#dc2626`） | `#f87171` | `--sw-danger`, `--sw-danger-dot`, `-soft`, `-border` | 任务阻塞、合入冲突、终止操作 |
| Boost 攻坚升档 | `#6d28d9` + `#c27803` 流光 | `#b794ff` + `#fbbf24` | `--sw-boost`, `--sw-boost-amber`, `--sw-boost-gradient` | `Boost` 模式/档位徽章、验收中、专家质询 |
| **角色：协调者（`coordinator`）** | `#a16207` / 填充 `#d99b1e` | `#f5c04f` / 填充 `#e5ad3b` | `--sw-role-coord*`, `.sw-pill-role-coordinator` | 蜂巢中心金色六边形、根协调者徽章 |
| **角色：执行者（`worker`）** | `#1d5ed8` / 填充 `#3b82f6` | `#78aeff` / 填充 `#60a5fa` | `--sw-role-worker*`, `.sw-pill-role-worker` | 垂直切片执行者六边形与徽章 |
| **角色：验证者（`verifier`）** | `#15803d` / 填充 `#16a34a` | `#4ed17e` / 填充 `#4ade80` | `--sw-role-verifier*`, `.sw-pill-role-verifier` | 只读验证者六边形与通过徽章 |
| **角色：攻坚专家（`critic`）** | `#6d28d9` / 填充 `#7c3aed` | `#b794ff` / 填充 `#a78bfa` | `--sw-role-critic*`, `.sw-pill-role-critic` | 分叉 Boost 质询专家六边形与徽章 |
| **角色：人工（`human`）** | `#0e7490` | `#5eead4` | `--sw-role-human*`, `.sw-pill-role-human` | 人工公共板插话标识 |
| **角色：系统（`system`）** | `--sw-fg-muted` | `--sw-fg-muted` | `--sw-role-system*`, `.sw-pill-role-system` | 看门狗与系统生命周期通知 |

### 3.3 Unified Diff 色彩令牌

`LandDiffModal` 直接消费 `--sw-diff-add-{bg,gutter,fg}`、`--sw-diff-del-{bg,gutter,fg}` 与 `--sw-diff-hunk-{bg,fg}`，无缝映射 DSH 原生 `--dsw-alias-file-diff-*` 令牌，使工作树合入预览与 DSH 原生变更视图保持一致手感。

### 3.4 中文优先排版、间距与圆角

- **无衬线字体（`--sw-font-sans`）**：优先继承 `--dsw-font-family`，兜底为 `'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Noto Sans SC', 'Hiragino Sans GB', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`。
- **等宽字体（`--sw-font-mono`）**：优先继承 `--ds-font-family-code`，刻意不追加裸 `monospace` 尾部，防止 Windows 中文回退到宋体（SimSun）。
- **标准字重纪律**：严格限定 `400`（`--sw-weight-normal`）、`500`（`--sw-weight-medium`）、`600`（`--sw-weight-semibold`），避免非标准字重 `550`/`650` 在 Windows DirectWrite 下渲染抖动。
- **等宽数字**：全部计数、`#seq` 编号、完成百分比、时间戳与指标统一启用 `font-variant-numeric: tabular-nums`（`.sw-tabular`）。
- **阶梯刻度**：字号 `11 / 12 / 13 / 14 / 15px`（`--sw-text-2xs`..`lg`）；间距 `4 / 8 / 12 / 16 / 20 / 24px`（`--sw-space-1`..`6`）；圆角 `4 / 8 / 12 / 16 / 20 / 999px` 对齐 `--dsw-radius-*`。

---

## 4. 多入口视觉架构与布局栅格

### 4.1 右侧栏面板（`蜂群协作`，4-Tab 清晰骨架）

同时针对窄侧栏（`320px–420px`）与宽屏/全屏（`640px+`）精调布局：

1. **紧凑吸顶顶栏（Sticky Header）**：单行截断标题、状态 + 模式双胶囊、4px 细进度条（等宽数字显示 `done/total`）与精简操作按钮组（`暂停` / `继续` / `终止` / `导出` / `刷新`）。
2. **4-Tab 分段导航栏**（对齐 DSH `SegmentedTabs`）：
   - **`总览`**：目标摘要卡、活跃任务速览、精简 Teamwork 清单与 `ScreenshotReel` 截图对比条（仅在存在 UI 截图时展示）。
   - **`消息板`**：筛选标签（`全部` / `关键里程碑` / `仅看某成员`）、可点击高亮跳转的 `#seq` 引用、`@mention` 胶囊、历史分页（`加载更早消息`）以及底部人工发言区（`Ctrl+Enter` 发送）。
   - **`成员与树`**：活跃与已终止成员分组展示，含角色徽章、脉冲绿点、`Boost` 档位、工作树路径与操作按钮（`查看会话` / `预览并合入` / `升档 Boost` / `终止`）。
   - **`蜂巢图`**：内嵌 `HiveDagView`，支持一键切换 **依赖图**、**蜂巢拓扑** 与 **双视图**，配备 `#1..#headSeq` 时间轴回放滑块与节点详情抽屉。

### 4.2 DSH 原生集成表面

- **输入框悬浮胶囊（`conversation.input.dock`，`order: 20`）**：单行 `36px` 磨砂浮卡（`.sw-glass`、`border-radius: var(--sw-radius-md)`），严格对齐 `GoalBar.module.css`。展示运行脉冲点、模式胶囊、任务进度、工作中人数及快捷 `暂停`/`继续` + `打开协作面板`。**空闲时返回 `null`**，对普通对话零干扰。
- **内联命令卡片（`conversation.chat.commandview`，键 `handoff` 与 `swarm`）**：对话流内结构化生命周期卡片，展示命令名、模式/状态、首行摘要、可展开日志与一键 `打开协作面板`。
- **会话活动岛（`sessionPanelActivities`，`id: 'dsh-swarm'`，`order: 240`，`showOnIsland: true`）**：协作运行期间同步呈现于 DSH 悬浮活动岛与会话面板中。
- **Git 工作树合入弹窗（`LandDiffModal`）**：采用 DSH 原生 `Modal` 几何（`border-radius: var(--sw-radius-xl)`、`--sw-shadow-modal`），展示增/改/删文件统计胶囊、语法着色 Unified Diff、非破坏性冲突警示（冲突时保留工作树不丢失代码）及一键 `确认合入主工作树`。

---

## 5. 交互状态与无障碍规范

| 界面元素 | 键盘与 ARIA 契约 | 视觉状态表现 |
| --- | --- | --- |
| 4-Tab 导航与消息板筛选 | `role="tablist"` / `role="tab"`、`aria-selected`、支持 `ArrowLeft`/`ArrowRight`/`Home`/`End` | 瞬时激活滑块（`--sw-dur-fast`），仅键盘导航显示 `--sw-focus-ring` |
| `LandDiffModal` 与截图灯箱 | `role="dialog"`、`aria-modal="true"`、按 `Esc` 或点击遮罩关闭 | 顺滑 `sw-fade-in` / `sw-rise-in`，截图灯箱固定深黑舞台 `--sw-bg-mask-photo` |
| 公共板人工发言框 | `Ctrl+Enter` / `Cmd+Enter` 发送；点击 `@成员` 快捷胶囊自动插入并聚焦 | 空内容或 RPC 请求中按钮置灰（`opacity: 0.45`）；操作结果通过顶部中文横幅反馈 |
| 运行中圆点与蜂巢活跃连线 | 状态点与 SVG 节点配备规范中文 `aria-label` | 脉冲扩散环（`sw-pulse-ring`）与虚线流动（`sw-edge-flow`） |
| 减弱动态效果 | `@media (prefers-reduced-motion: reduce)` | 自动停用全部 `sw-*` 动画与脉冲环，状态即时切换零晕动 |
| 窄侧栏适配（`320px`） | 零水平滚动溢出 | 弹性子项统一 `min-width: 0`，长路径与文本 `overflow-wrap: anywhere`，操作组自然折行 |

---

## 6. 零杂乱守则与中文微文案标准

### 零杂乱守则
1. **空闲零存在感**：未运行 `/handoff` 时，Composer Dock 与活动岛完全不占位；右侧栏仅呈现一张安静的中文空态引导卡与 `/handoff`、`/swarm` 启动提示。
2. **渐进式披露**：验收标准、完整工作树路径、已终止成员、命令详情日志、代码 Diff 均默认折叠或置于弹窗/抽屉中，按需展开。
3. **绝不静默失败**：所有 RPC 控制操作（`pause`、`resume`、`cancel`、`postHumanMessage`、`previewLand`、`landWorker`、`boostWorker`、`killWorker`）均须展示清晰中文成功或错误横幅。
4. **零轮询架构**：状态刷新完全依赖 `dshSwarm` `SessionProjection` 响应式推送，无定时轮询或闪烁重绘。

### 规范简体中文微文案表

| 类别 | 标准文案 |
| --- | --- |
| 协作状态 | `空闲` · `执行中` · `已暂停` · `已完成` · `已终止` |
| 协作模式 | `Swarm 蜂群` · `Boost 攻坚` · `Teamwork 团队` · `Fast 极速` |
| 任务状态 | `待办` · `进行中` · `验收中` · `已完成` · `阻塞` |
| 成员角色 | `协调者` · `执行者` · `验证者` · `攻坚专家` · `人工` · `系统` |
| 成员状态 | `工作中` · `休眠等待` · `已停驻` · `已终止` |
| 右侧栏 4-Tab | `总览` · `消息板` · `成员与树` · `蜂巢图` |
| 核心操作按钮 | `打开协作面板` · `预览并合入` · `确认合入主工作树` · `升档 Boost` · `查看会话` · `暂停` · `继续` · `终止` |
