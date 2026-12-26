# `LLMnotBook@0.6.0` 共存实证与 Token / 成本效率基准报告（`dsh-swarm`）

> **历史版本说明** 下文保留早期 Handoff 的设计与测试背景。当前插件已将协作与项目记忆拆分。功能配置和开发见[扩展指南](features.zh.md)，LLMnotBook 的直接调用、授权和人工收录流程见[项目记忆](project-memory.zh.md)。

> **测试套件：** [llmnotbook-compat.test.ts](../packages/dsh-swarm/test/llmnotbook-compat.test.ts)（`12/12 PASS`，Win `7.48s` / WSL2 ext4 `0.89s`，`tsc --noEmit` 零错误）
> **运行环境：** 隔离 Windows Node `v24.24.0`（`env/win/node/node.exe`），临时 `os.tmpdir()` 工作区并在 `finally` 中清理 — 零触碰 `env/win/sandbox-home` 与宿主 `~/.dsh`。
> **英文对照版：** [benchmark-and-llmnotbook-compat.md](./benchmark-and-llmnotbook-compat.md)

---

## 1. 核心结论摘要

- **`LLMnotBook@0.6.0` 无缝共存（`100%` 通过）：** `cordis.patch.yml`、RPC 频道、HTTP 路由、右侧栏标签页、CSS 前缀（`sw-*` vs `ln-*`）、`SessionProjection`、`PluginRecordMap`、`MessageSourceMap`、斜杠命令与工具命名空间**零冲突**。三大黄金运行时保证在进程内真实 Cordis 宿主机 + `LLMnotBook@0.6.0` 守卫模拟器上全部实测通过（并覆盖非 Git `inherit` 降级校验）。
- **Token 与成本效率（`Std-12k`，4 切片工程任务，瘦身后 `#87`）：** 基于真实 Cordis 请求报文采集到的 `dsh-swarm` **实测提示词与瘦身后工具 JSON Schema 体积**，`dsh-swarm` 达成：
  - 对比单代理串行 `(A)`：**峰值上下文 Token `-60.4%`**（峰值字符数 `-62.3%`，`5,997` vs `15,128` tok）。
  - 对比朴素话痨蜂群 `(B)`：**总输入 Token `-82.2%`**（朴素 `chars/4` 口径 `-83.9%`）。
  - **加权成本单位**较 `(B)` **`-90.9%`**（`99.95` vs `1,098.64`），较全强模型串行 `(A2-3x)` **`-73.7%`**（`380.22`），较全默认串行 `(A1-1x)` **`-21.1%`**（`126.74`）— **且同时包含并行工作树 + 独立只读 `verifier` + `boost` 重试**。
  - 对比 `(B)`：**协调者回合数 `-77.8%`（`9 -> 2`）**，**看门狗/监控 Token 为 `0`**（`(B)` 为 `26,080`）。
- **本专项捕获并已落地的 4 项真实修复：** 详见第 5 节（含 `tokens.css:9` P0 注释提前闭合缺陷与 `protocol.ts` 中 worker 的 `notebook_recall` schema 泄露）。

---

## 2. 静态命名空间与资产共存矩阵

`TanPowasd/LLMnotBook@0.6.0` 基准契约来自 [four-pillar-advisory.zh.md](./four-pillar-advisory.zh.md) 及消息板 `#44`/`#77`：

| 接触面 | `dsh-swarm` | `LLMnotBook@0.6.0` | 结论 |
| --- | --- | --- | --- |
| `cordis.patch.yml` 行 ID / 包名 | `id: dsh-swarm`、`name: dsh-swarm` | `dsh-llmnotbook`（`dshHomePath('llmnotbook')`） | **0 冲突** |
| 顶层 `inject`（Headless 安全性） | 不含 `connection`/`webServer`；惰性 `ctx.inject(['connection', 'webServer'])`（RPC）与 `ctx.inject(['webServer'])`（截图） | 强依赖 `connection` 与 `webServer`（`src/index.ts:27`），在 headless 下休眠 `PENDING` | **通过（Headless 安全）** |
| RPC 频道与鉴权 | `/dsh-swarm`（`peer?.principal?.kind === 'owner'`） | `/llmnotbook`（`peer?.principal?.kind === 'owner'`） | **0 冲突** |
| HTTP 截图路由 | `/api/dsh-swarm/artifact`（`auth: 'required'`，仅 owner） | 无 `/api/dsh-swarm/` 路由 | **0 冲突** |
| 右侧栏标签页 ID / kind / order | `id: 'dsh-swarm'`、`kind: 'dsh-swarm'`、顶栏 `order: 55`、引导 `order: 56` | `llmnotbook`（`order: 50/55`） | **0 ID 冲突** |
| CSS 前缀（`style.css`/`tokens.css`/`hive.css`/`surfaces.css`） | 严格 `.sw-*` / `--sw-*` / `sw-*` 关键帧（另含 `.sw-hv-root` 局部别名 `--_hv-*`） | `ln-*` | **0 冲突** |
| `SessionProjection` 键 | `dshSwarm`（`summary: false`） | 独立存储 | **0 冲突** |
| `PluginRecordMap` 键 | `plugin:dsh-swarm/board`、`plugin:dsh-swarm/roster`（`ignorable: true`） | `$DSH_HOME/llmnotbook/projects/<sha256>/` | **0 冲突** |
| `MessageSourceMap` 类型 | `dsh-swarm-dispatch` | `llmnotbook-reminder` | **0 冲突** |
| 斜杠命令 | `/handoff`、`/swarm` | `/notebook` | **0 冲突** |
| 工具可见性（`notebook_recall`） | 协调者保留；`origin: 'side'` worker 禁用（`COMPETING_WORKER_DENY_TOOLS`） | 只读 `notebook_recall`（`host: 'independent'`） | **通过（Worker 0 schema 泄露）** |

---

## 3. 运行时共存实证（三大黄金保证）

全部运行时测试均运行于真实 `@deepseek-ai/*` Cordis 服务（`LlmRuntime`、`JsonlSessionPersistence`、`SessionStore`、`SessionProjectionRegistry`、`SqliteSessionQueryEngine`、`AgentRegistry`、`AgentLoop`、`ToolsService`、`SystemPrompt`、`CommandRuntime`、`GoalService`、`UserQuestionService`），搭配严格复刻 `LLMnotBook@0.6.0` 守卫逻辑的 `MockLlmNotBookPlugin`（`cwd` SHA-256 哈希隔离、`session/event` `!configured()` 提前返回、`!origin && !parentSession` 主代理守卫、`sameRoute()` 精确路由授权校验）。

| 保证项 | 测试场景 | 实测结果 |
| --- | --- | --- |
| **1. 根协调者路由锁与授权保活** | `/handoff --boost` 下执行 worker `w1` 升档（`boost-pro`）、模拟 worker 429 容灾切换、3 次工具端切协调者模型（`name: 'coordinator'`、省略 `name`、`name: 'root-g1'`）与 2 次 `/dsh-swarm` `boostWorker` RPC 攻击 | **PASS（`1,352 ms`）**：5 次切协调者请求全部拒绝；`root.model` 全程保持 `mock/default-fast`；`root.session.header` 维持 `!origin && !parentSession` 与主 `cwd` 哈希；协调者提示词显式声明 `` `notebook_recall` 可用 ``；**3/3** 次 `notebook_recall` 返回 `status: 'ok'`；收尾摘要成功归档主 `cwd` 哈希；`w1` 工具列表零 `notebook_recall` schema |
| **2. 工作树 `cwd` 隔离与零锁争抢** | 真实 `git init` 仓库下并行 2 个 `workspace: 'tree'` worker（`slice-a`、`slice-b`）+ 1 个分叉 `critic-a`（`fork: 'slice-a'`、`workspace: 'tree'`） | **PASS（`3,141 ms`）**：3 名成员均为 `origin: 'side'`、非空 `parentSession`，且拥有 **3 个互不相同的 SHA-256 `cwd` 哈希**（与主仓库及兄弟间零碰撞）；来自 worker 的 `writer.lock` 写入 = **`0`**；主笔记本杂讯归档 = **`0`**；`observeSkippedUnconfigured > 0`；`notebook_recall` 已被剥离且直调旁路亦被拦截（`仅允许本项目主代理。`） |
| **2b. 非 Git `inherit` 降级防线** | 临时非 Git 目录强制降级至 `workspace: 'inherit'`（`worker.cwd === root.cwd`） | **PASS（`295 ms`）**：`origin: 'side'` 与 `parentSession: root.id` 依然生效；`notebook_recall` 被剥离且直调旁路仍被拒绝（`仅允许本项目主代理。`），而根协调者检索保持 `status: 'ok'`。*（诚实说明：因 `LLMnotBook/src/core.ts:86-96` 的 `observe()` 仅按 `db.configured()` 而非 `origin` 过滤，`tree` 模式仍是零噪音归档隔离的首选。）* |
| **3. Headless 休眠安全兼容** | 移除 `connection`/`webServer`、注入 `appExit`；`MockLlmNotBookPlugin` 保持 `PENDING` 休眠 | **PASS（`289 ms`）**：`dsh-swarm` 正常启动，RPC 注册表为空，`notebook_recall` 未注册，协调者提示词准确标注 `` 无 `notebook_recall` ``，非 Git `/handoff --fast` 自动降级 `inherit` 并干净收尾至 `status: 'done'`（`0` 错误） |

---

## 4. 确定性 Token 与成本效率基准（4 切片任务）

### 4.1 评测方法与真实开销实测

- **估算器（确定性、零外部 Tokenizer 依赖）：** 双语公式 `estimateTokens(text) = ceil(cjk * 1.15 + other / 4)`，同时并列给出朴素 `chars/4` 口径供交叉核验。
- **成本单位（明确为示意性档位倍率，非具体厂商美元报价）：** `default = 1.0x`，`boost / 同构高价模型 = 3.0x`（`costUnits = sum(inputTokens * tierRatio) / 1000`）。
- **任务夹具（A/B/C 完全一致）：** 4 个垂直切片（`auth-api`、`ui-panel`、`storage-db`、`e2e-tests`），其中 `ui-panel` 验收退回 1 次（含缺陷反馈 + 定点修复 + 全量复测），全程跨越 4 个监控周期（约 12 分钟）。
- **真实 Cordis 请求体采集值（`dsh-swarm`，瘦身后 `#87`）：**
  - 协调者 `toolNames`：`[ask_user_question, post_message, read_board, swarm, swarm_wait]` *（激活期间禁配 `create_goal`、`update_goal`、`get_goal`）*
  - Worker `toolNames`：`[post_message, read_board, swarm, swarm_wait]` *（`notebook_recall` 与 `get_goal` 均已裁除）*
  - 协调者静态提示词：**`2,674 chars (~1,393 tok)`** ｜ 工具 JSON：**`4,138 chars (~1,035 tok)`** *（较 Phase C 瘦身前 `7,413 chars / ~2,501 tok` 降 **`-58.6%` tok**）*
  - Worker 静态提示词：**`1,493 chars (~623 tok)`** ｜ 工具 JSON：**`2,111 chars (~528 tok)`** *（较 Phase C 瘦身前 `4,259 chars / ~1,712 tok` 降 **`-69.2%` tok**）*

### 4.2 紧凑规模（`Compact-3k`，约 3k 字符/切片 — 固定开销压测）

| 策略 | 总回合 | 协调者回合 | 监控回合 | 峰值字符 | 峰值 Token | 总输入 Tok | 朴素 `chars/4` | 成本单位 | 看门狗 Tok |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `(A1) Compact-3k Serial (1x)` | 15 | 15 | 0 | 16,015 | 4,004 | 34,397 | 34,397 | 34.40 | 0 |
| `(A2) Compact-3k Serial (3x)` | 15 | 15 | 0 | 16,015 | 4,004 | 34,397 | 34,397 | 103.19 | 0 |
| `(B) Compact-3k Naive Swarm` | 41 | 9 | 4 | 31,627 | 7,907 | 103,658 | 103,658 | 310.97 | 7,360 |
| **`(C) Compact-3k dsh-swarm`（瘦身后 `#87`）** | **19** | **2** | **0** | **7,702** | **2,650** | **38,151** | **32,106** | **58.00** | **0** |

**对比增幅（`Compact-3k`，`#87`）：** `peakChars` 较 `(A)` **`-51.9%`** ｜ `peakTok` 较 `(A)` **`-33.8%`** *（由 Phase C 瘦身前 `4,126` vs `4,004` 的 `+3.0%` 彻底翻正！）* ｜ `totalInputTok` 较 `(B)` **`-63.2%`**（`chars/4`：**`-69.0%`**）｜ `costUnits` 较 `(B)` **`-81.3%`** ｜ `costUnits` 较 `(A2-3x)` **`-43.8%`** ｜ `coordTurns` 较 `(B)` **`-77.8%`（`9 -> 2`）**。

> **诚实盈亏平衡洞察：** 即使工具 Schema 瘦身 58.6%–69.2% 后，在极小的 3k 字符/切片任务上拉起多 worker 仍高于低价单代理 `(A1-1x)`（`58.00` vs `34.40`），但峰值上下文已降低 `-33.8%` 且较全强单代理 `(A2-3x)` 省 `-43.8%`。微小单文件改动请继续遵循 **`1 / 2 / 3+` 规模法则**。

### 4.3 标准规模（`Std-12k`，约 12k 字符/切片 — 真实多文件工程）

| 策略 | 总回合 | 协调者回合 | 监控回合 | 峰值字符 | 峰值 Token | 总输入 Tok | 朴素 `chars/4` | 成本单位 | 看门狗 Tok |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `(A1) Std-12k Serial (1x)` | 15 | 15 | 0 | 60,511 | 15,128 | 126,741 | 126,741 | 126.74 | 0 |
| `(A2) Std-12k Serial (3x)` | 15 | 15 | 0 | 60,511 | 15,128 | 126,741 | 126,741 | 380.22 | 0 |
| `(B) Std-12k Naive Swarm` | 41 | 9 | 4 | 116,707 | 29,177 | 366,213 | 366,213 | 1,098.64 | 26,080 |
| **`(C) Std-12k dsh-swarm`（瘦身后 `#87`）** | **19** | **2** | **0** | **22,790** | **5,997** | **65,170** | **59,124** | **99.95** | **0** |

**对比增幅（`Std-12k`，`#87`）：** `peakChars` 较 `(A)` **`-62.3%`** ｜ `peakTok` 较 `(A)` **`-60.4%`** *（较瘦身前 `-52.5%` 再降 `7.9 pp`）* ｜ `totalInputTok` 较 `(A)` **`-48.6%`** ｜ `totalInputTok` 较 `(B)` **`-82.2%`**（`chars/4`：**`-83.9%`**）｜ `costUnits` 较 `(B)` **`-90.9%`** *（较 `-87.7%` 再省 `3.2 pp`）* ｜ `costUnits` 较 `(A2-3x)` **`-73.7%`** ｜ `costUnits` 较 `(A1-1x)` **`-21.1%`** ｜ `coordTurns` 较 `(B)` **`-77.8%`（`9 -> 2`）**。

```mermaid
flowchart LR
  A["(A) Serial 12k: 126.7k tok, 15.1k peak"] --> C["(C) dsh-swarm (#87): 65.2k tok, 6.0k peak, 100.0 cost"]
  B["(B) Naive Swarm: 366.2k tok, 29.2k peak, 1098.6 cost"] --> C
```

### 4.4 效率优势来源拆解

1. **零拷贝 `#seq` 指针：** 用 `#seq` 引用与 `read_board{seqs:[...]}` 定点拉取，取代 2–9 KB 报告全文复制粘贴。
2. **非 CC `@name` 唤醒门铃：** `worker <-> verifier` 返工闭环直连，绝不无故惊动 `@coordinator`（协调者回合 `9 -> 2`，`-77.8%`）。
3. **同回合 `[done] + swarm_wait`：** 消除独立的发消息回合与等待回合（总回合 `41 -> 19`）。
4. **零 Token 宿主看门狗：** Cordis `setInterval` 看门狗完全替代 LLM 定时轮询监控（`Std-12k` 从 `26,080` 降至 `0` token）。
5. **两档 `boost` 路由：** 协调者与常规切片保持 `1.0x`（同时保护 `LLMnotBook` 根授权），仅 `verifier` 与升档重试使用 `3.0x`。

---

## 5. 本专项捕获并已验证的问题清单

| # | 严重度 | 位置 | 发现问题 | 修复与验证 |
| --- | --- | --- | --- | --- |
| 1 | **P0（CSS 解析）** | `src/ui/tokens.css:9` | 注释 `(--dsw-*/--dsh-*)` 内含字面量 `*/`，提前闭合块注释，威胁后续 `body, .sw-scope` 变量块 | 已由 `@ui-director` 修复（`#88`，改为 `--dsw-* and --dsh-*`）；`esbuild` CSS 告警为空 `[]` |
| 2 | **P2（Token/UX）** | `src/protocol.ts:39-55` | `COMPETING_WORKER_DENY_TOOLS` 漏列 `'notebook_recall'`，向 worker 白泄 schema token 且易误调收 `unavailable` | 已由 `@sdk-architect` 修复（`#81`）；实测 live worker `toolNames` 已不含 `notebook_recall` |
| 3 | **P2（Token 泄露）** | `src/board.ts:261` | `wakeupText` 直接内联无上限 `record.text` 至每个被 `@` 成员的收件箱 | 已由 `@env-win` 修复（`#86`）；超过 `500` 字符自动截断并附 `read_board{seqs:[#seq]}` 指针 |
| 4 | **P2（Token 泄露）** | `src/prompt.ts:135-143` | `formatStateContext` 旧版在每轮重复展开全部 `killed` 成员 | 已由 `@env-win` 修复（`#86`，响应 `#71`）；已折叠为 `已终止:N` |

*已于 `#79`–`#87` 闭环：* `'get_goal'`（及协调者侧 `'create_goal'`/`'update_goal'`）均已裁除，并已在 `test/unit.test.ts` 永久锁死 LLM 工具 Schema 预算门禁（协调者 `swarm` `<= 2,200 chars`、worker `swarm` `<= 1,400 chars`）。

---

## 6. 复现命令与文件卫生

```powershell
cd packages\dsh-swarm
..\..\env\win\node\node.exe .\node_modules\vitest\vitest.mjs run test/llmnotbook-compat.test.ts --reporter=verbose
```

实测输出：`Test Files 1 passed (1) · Tests 12 passed (12) · Win 7.48s / WSL2 ext4 0.89s`（`exit=0`）。
