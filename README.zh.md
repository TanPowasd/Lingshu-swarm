# Lingshu-swarm

> **形为 Swarm，核为 Handoff。** 面向 [`@deepseek-ai/dsh`](https://www.npmjs.com/package/@deepseek-ai/dsh)（基准验证版本 `0.3.0-rc.4`）的零核心修改、四大支柱自主多智能体协作内核（`packages/dsh-swarm`）。

[English README](README.md) · [插件完整手册（中文）](packages/dsh-swarm/README.zh.md) · [Plugin Manual (EN)](packages/dsh-swarm/README.md)

用户输入一次 **`/handoff <目标>`**（或对等别名 **`/swarm <目标>`**），即可将端到端研发任务移交给一个持久化的多智能体内核。该内核融合了四种互补协作模式：

- **`swarm`** — 并行同伴蜂群、`origin: 'side'` 独立会话、双平面内核（紧凑账本 + 零 JSONL 膨胀 SSE 实时遥测）、公共板 `@mention` 精准唤醒与内核游标钳制的零 token `swarm_wait`
- **`boost`** — 真三档模型路由（`workerModel` / 默认模型 / `boostModel` + `SwarmRouter` 三态熔断器、4 套预设、`modelAllowlist`、粘性故障转移与可选只读 CC Switch SQLite 导入）与去偏见对抗验收循环
- **`teamwork`** — 增量结构化任务清单（`plan` / `ownedPaths` / `blockedBy` / `acceptance`）、异构执行器（`agent`：`dsh`、`claude`、`codex`、`wsl:*`）、DAG 自动推进，以及落盘主树前的影子集成树自动验证队列
- **`grill-me`（轻量门控）** — 遇到模糊目标且处于交互界面时，先查项目记忆与代码事实再通过原生 `ask_user_question` 最多提 3 个精炼选择题（`--fast` 或 headless 自动跳过）

---

## 四大支柱架构

```mermaid
flowchart TD
    U["用户: /handoff 或 /swarm 目标"] --> C["根协调者 (主仓库 cwd · 默认模型固定)"]
    C -->|"1. 启动前记忆召回 (可选)"| NB["支柱 4 · LLMnotBook<br/>(跨会话决策与 @recent 证据 · 仅限根协调者)"]
    C -->|"2. 轻量澄清 (最多 3 题)"| Q["ask_user_question<br/>(--fast / headless 自动跳过)"]
    C -->|"3. 任务拆解与派发"| B["支柱 3 · 公共板 Public Board<br/>(只追加 #seq · @name 唤醒门铃 · PluginRecordMap)"]
    B <-->|"原子 swarm_wait (0 token) + 宿主看门狗"| W["支柱 2 · 唤醒 Wakeup<br/>(SwarmSessionManager · origin: side · 429 容灾)"]
    W --> W1["Worker A (默认模型)"]
    W --> W2["Worker B (失败2次可升档 boost)"]
    W --> V["Verifier / Critic (硬只读 · boostModel)"]
    W1 --> T1["支柱 1 · Git Tree<br/>(.dsh-swarm/worktrees/w-a + node_modules 联接)"]
    W2 --> T2["支柱 1 · Git Tree<br/>(.dsh-swarm/worktrees/w-b + stash create 快照)"]
    T1 & T2 -->|"git add -N -> diff --binary -> apply --3way"| C
    C -->|"验收合入 + 最终中文总结"| NB
```

> **为什么 `LLMnotBook` 仅保留在根协调者？** `TanPowasd/LLMnotBook@0.6.0` 按规范化 `cwd` 哈希隔离项目，拒绝 `origin: 'side'` 子会话调用 `notebook_recall`，且在主代理切换模型时会立即吊销召回授权。`dsh-swarm` 固定根协调者模型路由、让 worktree worker 自动充当噪音过滤器，在零锁争抢和零魔改前提下完整保留跨会话证据链。详见 [`docs/four-pillar-advisory.zh.md`](docs/four-pillar-advisory.zh.md)。

---

## 快速开始

> **安全默认承诺：** 本仓库所有启动器与默认安装脚本都将状态严格隔离在沙盒目录内，**不会**读取或修改你真实的 `~/.dsh` 或 `~/.agents`。仅当你显式传入 `-Target global`（或 `--target global`）并手动确认后，才会写入你的全局 profile。

### 1. Windows 洁净隔离环境（立即可用）

运行环境已锁定 `@deepseek-ai/dsh@0.3.0-rc.4` + 隔离 Node.js `v24.24.0` + 隔离 `pnpm@11.7.0` + 便携式 PowerShell `7.4.22`（`env/win/pwsh/pwsh.exe`，由 `.\scripts\setup-pwsh7-win.ps1` 安装）于 `env/win/`，沙盒根目录为 `env/win/sandbox-home/`：

```powershell
# 查看隔离运行时版本（零泄露、不碰全局 ~/.dsh）
.\scripts\dsh-win.ps1 --version

# 仅构建 dsh-swarm（使用隔离 Node.js）
.\scripts\dev-web-win.ps1 -BuildOnly

# 预演安装到隔离 sandbox-home 的 web profile（不写盘）
.\scripts\install-dsh-swarm-win.ps1 -DryRun

# 安装到隔离 sandbox-home 的 web profile
.\scripts\install-dsh-swarm-win.ps1
```

需要重置 Windows 沙盒目录时：

```powershell
.\scripts\reset-win-env.ps1              # 完全清空并重建 sandbox-home
.\scripts\reset-win-env.ps1 -KeepDotEnv  # 保留 sandbox-home\.dsh\.env
```

### 2. 一键启动隔离 Web UI（Windows 与 WSL2 双端）

一条命令完成「构建 -> 安装/更新到隔离 `web` profile -> 启动本地 Web UI」：

```powershell
# Windows 默认启动在 http://127.0.0.1:3188（默认清除 DEEPSEEK_* 环境变量）
.\scripts\dev-web-win.ps1

# 透传当前终端里的 DEEPSEEK_* API Key，并指定端口与不自动打开浏览器
.\scripts\dev-web-win.ps1 -PassDeepSeekEnv -Port 3200 -NoOpen

# 先预演命令，不实际执行
.\scripts\dev-web-win.ps1 -DryRun -PassDeepSeekEnv -Port 3200 -NoOpen
```

```bash
# WSL2 / Linux 1:1 对等脚本（http://127.0.0.1:3188；绝不触碰真实 ~/.dsh）
bash scripts/dev-web-wsl.sh --skip-build --no-open   # /mnt/<drive> 目录复用预构建 lib/
bash scripts/dev-web-wsl.sh --dry-run --pass-deepseek-env --port 3200 --no-open
```

打开浏览器进入会话后，在输入框运行 `/handoff <你的任务目标>`（或点击右上角“蜂群协作”图标）即可打开右侧栏实时看板（含 SSE 实时动态、KV 缓存/预算仪表盘、事务型 Diff 预览与回滚及自适应蜂巢/DAG 视图）。

### 3. WSL2（`Ubuntu-24.04`）洁净隔离环境（已验证）

WSL2 隔离运行时（`Linux 6.6.87.2-microsoft-standard-WSL2 x86_64`）已**完成真机验证**，锁定 Node.js `v24.24.0`、`pnpm@12.30.1` 与 `@deepseek-ai/dsh@0.3.0-rc.4`（Phase E 微内核原生 ext4 全量 `9/9` 测试套件、`133/133` 用例 `8.59s` 全绿，Windows `40.49s` 全绿；详见 [`env/wsl/README.zh.md`](env/wsl/README.zh.md)、[`docs/env-verification-report.zh.md`](docs/env-verification-report.zh.md) 与 [`docs/dsh-swarm-architecture.zh.md`](docs/dsh-swarm-architecture.zh.md) §0）：

```powershell
# 1. 预检 WSL2 与初始化原生 ext4 隔离运行时（Node v24.24.0 + dsh 0.3.0-rc.4）
.\scripts\dsh-wsl.ps1 -CheckOnly
.\scripts\dsh-wsl.ps1 -Setup

# 2. 冒烟检查
.\scripts\dsh-wsl.ps1 --version
.\scripts\dsh-wsl.ps1 headless --dump-config
```

随后在 WSL 终端内安装 `dsh-swarm`（默认隔离沙盒，不会触碰真实 `~/.dsh`）：

```bash
bash scripts/install-dsh-swarm-wsl.sh --dry-run
bash scripts/install-dsh-swarm-wsl.sh --skip-build  # /mnt/<drive> 目录复用预构建 lib/
```

> **性能与构建提示：** 在 Windows `/mnt/<drive>` 挂载目录中，`packages/dsh-swarm/node_modules/@esbuild` 仅包含 `win32-x64`，请在 Windows 构建后传入 `--skip-build`。若需最快 `pnpm`/`git worktree` I/O 及 Linux 原生构建，建议克隆至 WSL 原生 ext4（如 `~/Lingshu-swarm`），先在 `packages/dsh-swarm` 执行 `npm install --no-package-lock --legacy-peer-deps`，再运行 `install-dsh-swarm-wsl.sh`。

### 4. 可选：显式安装到你的真实全局 `dsh` Profile

确认要在日常使用的 `dsh` 中启用 `dsh-swarm` 时（支持交互确认 + `--dry-run` 预演）：

```powershell
# Windows（必须显式传 -Target global，默认需要输入 yes 确认）
.\scripts\install-dsh-swarm-win.ps1 -Target global -Profile web -DryRun
.\scripts\install-dsh-swarm-win.ps1 -Target global -Profile web

# 随时卸载
dsh plugin --profile web remove dsh-swarm
```

```bash
# WSL / Linux（必须显式传 --target global，非交互环境需加 --yes）
bash scripts/install-dsh-swarm-wsl.sh --target global --profile web --dry-run
bash scripts/install-dsh-swarm-wsl.sh --target global --profile web

# 随时卸载
dsh plugin --profile web remove dsh-swarm
```

---

## 仓库目录导览

| 路径 | 用途 |
|---|---|
| [`packages/dsh-swarm/`](packages/dsh-swarm/README.zh.md) | `dsh-swarm` 模块化微内核插件（`SwarmKernel`、`DshHookGateway`、`ActionRegistry`、`11` 模块 DAG、`14` 个薄门面、Host ESM + Browser `client.js` + 测试） |
| [`scripts/dev-web-win.ps1`](scripts/dev-web-win.ps1) / [`scripts/dev-web-wsl.sh`](scripts/dev-web-wsl.sh) | Windows 与 WSL2 一键隔离 Web UI 构建与启动脚本 |
| [`scripts/install-dsh-swarm-win.ps1`](scripts/install-dsh-swarm-win.ps1) | Windows 双模式安装器（默认 `sandbox`，显式 opt-in `global`） |
| [`scripts/install-dsh-swarm-wsl.sh`](scripts/install-dsh-swarm-wsl.sh) | WSL / Linux 镜像双模式安装器（严格 LF） |
| [`scripts/dsh-win.ps1`](scripts/dsh-win.ps1) / [`scripts/reset-win-env.ps1`](scripts/reset-win-env.ps1) / [`scripts/setup-pwsh7-win.ps1`](scripts/setup-pwsh7-win.ps1) | Windows 零泄露隔离启动器、沙盒重置与便携 `pwsh 7.4.22` 安装脚本 |
| [`scripts/dsh-wsl.ps1`](scripts/dsh-wsl.ps1) / [`scripts/dsh-wsl.sh`](scripts/dsh-wsl.sh) | WSL2 预检桥接与零泄露 Linux 启动器 |
| [`env/wsl/`](env/wsl/README.zh.md) | WSL 原生 ext4 运行时锁定清单与 `setup-wsl.sh` |
| [`examples/smoke-plugin/`](examples/smoke-plugin/README.zh.md) | 最小可运行 `dsh` 插件参考示例 |
| `docs/` | 中英文 1:1 架构研究、SDK 源码审计与验证报告（见下表） |

---

## 文档索引（中英文 1:1 成对）

| 主题 | 简体中文 | English |
|---|---|---|
| **`dsh-swarm` 用户手册（命令、配置、Web UI、排障）** | [`packages/dsh-swarm/README.zh.md`](packages/dsh-swarm/README.zh.md) | [`packages/dsh-swarm/README.md`](packages/dsh-swarm/README.md) |
| **Phase D 四大支柱终审签收报告** | [`docs/phase7-mira-ccswitch-signoff.zh.md`](docs/phase7-mira-ccswitch-signoff.zh.md) | [`docs/phase7-mira-ccswitch-signoff.md`](docs/phase7-mira-ccswitch-signoff.md) |
| **Phase C / v0.2 终审签收报告** | [`docs/phase6-v02-signoff.zh.md`](docs/phase6-v02-signoff.zh.md) | [`docs/phase6-v02-signoff.md`](docs/phase6-v02-signoff.md) |
| **Phase 5 最终验收签收报告** | [`docs/phase5-final-signoff.zh.md`](docs/phase5-final-signoff.zh.md) | [`docs/phase5-final-signoff.md`](docs/phase5-final-signoff.md) |
| **四大支柱方案咨询建议（V1 实施基线）** | [`docs/four-pillar-advisory.zh.md`](docs/four-pillar-advisory.zh.md) | [`docs/four-pillar-advisory.md`](docs/four-pillar-advisory.md) |
| **阶段 4 基线验证报告** | [`docs/phase4-verification-report.zh.md`](docs/phase4-verification-report.zh.md) | [`docs/phase4-verification-report.md`](docs/phase4-verification-report.md) |
| **UI 设计系统与交互规范（深/浅双色）** | [`docs/ui-design-system.zh.md`](docs/ui-design-system.zh.md) | [`docs/ui-design-system.md`](docs/ui-design-system.md) |
| **安全红队与可靠性审计报告** | [`docs/security-and-reliability-audit.zh.md`](docs/security-and-reliability-audit.zh.md) | [`docs/security-and-reliability-audit.md`](docs/security-and-reliability-audit.md) |
| **`LLMnotBook` 兼容性与 Token 效率基准** | [`docs/benchmark-and-llmnotbook-compat.zh.md`](docs/benchmark-and-llmnotbook-compat.zh.md) | [`docs/benchmark-and-llmnotbook-compat.md`](docs/benchmark-and-llmnotbook-compat.md) |
| **提示词契约与多轮场景评测报告** | [`docs/prompt-benchmarks.zh.md`](docs/prompt-benchmarks.zh.md) | [`docs/prompt-benchmarks.md`](docs/prompt-benchmarks.md) |
| **`dsh-swarm` 架构规范（Phase E 微内核 + Phase 3 基线）** | [`docs/dsh-swarm-architecture.zh.md`](docs/dsh-swarm-architecture.zh.md) | [`docs/dsh-swarm-architecture.md`](docs/dsh-swarm-architecture.md) |
| **Antigravity Swarm 源码级机制分析** | [`docs/antigravity-swarm-analysis.zh.md`](docs/antigravity-swarm-analysis.zh.md) | [`docs/antigravity-swarm-analysis.md`](docs/antigravity-swarm-analysis.md) |
| **`@deepseek-ai/dsh` 内部机制与零泄露隔离** | [`docs/dsh-internals-and-isolation.zh.md`](docs/dsh-internals-and-isolation.zh.md) | [`docs/dsh-internals-and-isolation.md`](docs/dsh-internals-and-isolation.md) |
| **`@deepseek-ai/dsh` 插件 SDK 开发指南** | [`docs/dsh-plugin-sdk-guide.zh.md`](docs/dsh-plugin-sdk-guide.zh.md) | [`docs/dsh-plugin-sdk-guide.md`](docs/dsh-plugin-sdk-guide.md) |
| **阶段 1 环境与隔离验证报告** | [`docs/env-verification-report.zh.md`](docs/env-verification-report.zh.md) | [`docs/env-verification-report.md`](docs/env-verification-report.md) |
| **WSL 洁净运行时指南** | [`env/wsl/README.zh.md`](env/wsl/README.zh.md) | [`env/wsl/README.md`](env/wsl/README.md) |
| **最小冒烟插件示例** | [`examples/smoke-plugin/README.zh.md`](examples/smoke-plugin/README.zh.md) | [`examples/smoke-plugin/README.md`](examples/smoke-plugin/README.md) |
