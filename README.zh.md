# 灵枢 · Lingshu

[English](README.md) · [安装和迁移](docs/features.zh.md) · [开发热插拔模块](docs/hot-modules.zh.md) · [架构与发布](docs/module-runtime.zh.md) · [交接简报](docs/ai-handoff.zh.md) · [项目记忆](docs/project-memory.zh.md)

灵枢是 DeepSeek Harness 的模块框架。`dsh-swarm` 0.3.0 保留原插件名，只提供核心框架与功能中心。全新安装时有 **0 个业务模块**。安装、更新或卸载一个模块，无需重新构建主插件。

| 包 | 启用后提供 | 单独运行 |
| --- | --- | --- |
| [核心与功能中心](packages/dsh-swarm/README.zh.md) | `/lingshu`、目录、安装器、运行时和 SDK | 可独立启动 |
| [蜂群协作](packages/lingshu-handoff/README.zh.md) | `/handoff`、看板、工作树、验证、交接简报和 `/lingshu-handoff` | 可单用，项目记忆和 PTC 可选 |
| [项目记忆](packages/lingshu-memory/README.zh.md) | `/lingshu memory`、最近查证状态、笔记本入口和 `/lingshu-memory` | 可单用，历史检索由另装的 LLMnotBook 提供 |
| [灵枢 · PTC](packages/lingshu-ptc/README.zh.md) | Web 新会话可选的 `lingshu-ptc` 预设 | 可单用，保留默认预设 |
| [Skydive · 后台协作](packages/lingshu-skydive/README.zh.md) | `/lingshu skydive`、真实浏览器和 Windows 后台点击、滚动、输入、模型标注、隔离草稿与 `/lingshu-skydive` | 可单用。默认只标注，不注入系统键鼠 |
| [任务清单](examples/hot-modules/task-list.lingshu.json) | 文本整理、生成式表单、命令、技能和工具示例 | 轻量模块，可直接导入 |

已有核心可在发行目录运行 `node stage-modules.mjs --profile web skydive`，从功能中心安装 [Skydive 独立模块](packages/lingshu-skydive/README.zh.md)。[模型和窗口实测](docs/skydive-validation.zh.md)给出了计时口径与复现方法。[设计分析](docs/skydive.zh.md)和[离线演练](examples/skydive/index.html)保留了交互研究，演练使用模拟数据。

## 从发行包安装

解压后进入发行目录。在已安装 DSH 的环境中运行下列命令。Node.js 支持 `^24.22.3 || >=26.13.1`，配置与测试基线为 DSH `0.3.0-rc.4`。

```sh
dsh plugin --profile web add ./dsh-swarm-0.3.0.tgz
node stage-modules.mjs --profile web
dsh --profile web
```

第二行只备好本机模块。也可只复制指定包，例如 `node stage-modules.mjs --profile web handoff memory`。在会话顶部打开「灵枢功能中心 → 安装模块」，检查包来源、权限和内容指纹，点「确认安装」再启用。模块开关对当前配置的所有会话生效。以后点开模块使用「更新模块」即可替换版本。

原生模块会在宿主进程中执行，必须先放进该配置的本机目录。页面可复制具体路径。轻量模块直接拖入安装页。主插件、安装器、模块和开发包都可分别分发。`stage-modules.mjs` 跟随当前系统的 `DSH_HOME`，请勿混用个人配置和开发沙盒。

**从 0.2 升级**　先暂停活动协作并备份配置。升级一次主插件，然后分别安装要保留的模块。原有协作事件和项目文件保留。若需要继续使用 `lingshu-ptc` 预设的旧会话，先启用 PTC 再恢复会话。详见[迁移和 Headless 操作](docs/features.zh.md)。

## 从源码开始

在仓库根目录执行。核心构建与模块构建是独立步骤。

```sh
npm --prefix packages/dsh-swarm ci --legacy-peer-deps
npm --prefix packages/dsh-swarm run build
npm --prefix packages/dsh-swarm run build:modules
dsh plugin --profile web add ./packages/dsh-swarm
```

启动 DSH Web，复制任一模块 `dist/current.txt` 所指的文件到安装页显示的目录，点「刷新列表」。若使用仓库隔离环境，先配置 Windows 或 [WSL](env/wsl/README.zh.md) 运行时，用 `scripts/dev-web-win.ps1` 或 `scripts/dev-web-wsl.sh` 启动，复制文件到对应沙盒的模块目录。

只开发某个模块时，例如运行 `npm --prefix packages/lingshu-memory run build`。使用独立开发包可完全脱离仓库。

```sh
npm run module:new -- notes "笔记整理" --native --web --skill --tool
npm run module:pack -- extensions/notes --stage web
```

上面两行在开发包根目录执行。`--stage web` 需要同机已有对应配置，去掉此参数即可只生成模块文件。

## 使用与验证

- 只做项目查证时启用项目记忆。使用 `/lingshu memory` 确认可用入口。检索还需在 LLMnotBook 中按项目、模型和来源授权。
- 需要分工时启用 Handoff。输入 `/handoff --team 实现订单分页并验证末页行为`，在交接前执行 `/handoff brief --json`。两模块都启用时，`/handoff memory` 可生成供人工复核的草稿。
- 可选 PTC 预设用 `run_code` 编排工具，实际能力以本轮声明为准。`notebook_recall` 仅允许主会话单独直接调用。
- 无宿主时运行 `node packages/lingshu-handoff/lib/brief.js --json examples/ai-handoff/session.jsonl`。发行包用 `node offline/handoff-brief.mjs --json <日志文件>`。
- 在 `packages/dsh-swarm` 目录运行 `npm run check`、`npm run test:core` 验证框架。`npm run check:all`、`npm run test:all` 验证全仓，集成测试位于 [integration/test](integration/test)。SDK 路径可通过 `LINGSHU_DSH_RUNTIME_DIR` 指定。

## 历史资料

以下研究与阶段报告记录了拆分前的实现、设计取舍和历史测试数据。当前版本的安装路径与开发接口以以上说明为准。

| 主题 | 简体中文 | English |
|---|---|---|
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
