# `@deepseek-ai/dsh` 内部机制与零泄漏隔离规范

> **基准参考版本：** `@deepseek-ai/dsh@0.3.0-rc.4`（截至审计时为 npm `latest` 与 `next` 标签；已直接对照 `env/win/node_modules/@deepseek-ai/*` 源码验证）。
> **范围：** 精确的运行时要求、CLI 模式与参数标志、文件系统路径、环境变量、`.env` 与凭据分层规则、父目录发现规则、Windows 与 WSL 零泄漏隔离检查清单，以及跨平台差异。

---

## 1. 运行时与包元数据

已通过 [`@deepseek-ai/dsh/package.json`](../env/win/node_modules/@deepseek-ai/dsh/package.json) 验证：

| 字段 | 值 | 源码出处 |
|---|---|---|
| 包名与版本 | `@deepseek-ai/dsh@0.3.0-rc.4` | `dsh/package.json:2-4` |
| 模块格式 | ESM (`"type": "module"`) | `dsh/package.json:13` |
| CLI 可执行入口 | `dsh` -> `lib/bin.js` (`src/bin.ts`) | `dsh/package.json:14-16` |
| 公开导出 | `./profile-boot`、`./lib/*`、`./package.json` | `dsh/package.json:186-193` |
| Node.js 版本要求 | `^24.22.3 \|\| >=26.13.1` | `dsh/package.json:194-196` |
| 插件运行时框架 | `@deepseek-ai/cordis` (`~4.2.1`)、`@deepseek-ai/cordis-plugin-loader` (`~1.2.1`)、`@deepseek-ai/cordis-plugin-include` (`~1.2.1`) | `dsh/package.json:27-31` |
| `dsh plugin` 包管理器 | `pnpm`（>=10 语义：`pnpm-workspace.yaml` 配置 `nodeLinker: hoisted`、`autoInstallPeers: false`、`allowBuilds`） | `dsh/src/plugin.ts:99-106`, `dsh-app-boot/src/profile.ts:210-219` |

---

## 2. CLI 调用模式、参数标志与内置 Profile

已对照 [`dsh/src/args.ts`](../env/win/node_modules/@deepseek-ai/dsh/src/args.ts)、[`dsh/src/bin.ts`](../env/win/node_modules/@deepseek-ai/dsh/src/bin.ts)、[`dsh/src/plugin.ts`](../env/win/node_modules/@deepseek-ai/dsh/src/plugin.ts) 与 [`dsh-official-bundles/src/bundles.ts`](../env/win/node_modules/@deepseek-ai/dsh-official-bundles/src/bundles.ts) 验证。

### 2.1 启动器模式与参数标志（`dsh/src/args.ts`）

启动器自身的标志**必须位于**应用专属参数之前（`passThroughOptions()` + `enablePositionalOptions()`）。第一个无法识别的 token 即标志着传给已启动插件树的 `args` 的起点，通过 `ctx.cmdlineArgs` 原样传递（`dsh/src/args.ts:169-177`）。位置参数 `dsh <name> ...` 是 `dsh --profile <name> ...` 的简写，除非 `<name>` 为 `plugin`（`dsh/src/args.ts:216-218`）。

| 模式 / 参数标志 | 行为 | 说明 |
|---|---|---|
| `-V, --version` | 打印 `getDshRuntimeVersion()` 并退出码 `0` | `dsh/src/args.ts:164` |
| `-h, --help`（未指定 profile） | 打印启动器帮助并退出码 `0` | 当指定了 profile（如 `dsh web --help`）时，`-h`/`--help` 会透传给应用插件 |
| `--profile <name>` / `<name>` | 启动位于 `$DSH_HOME/profiles/<name>` 下的 profile | 拒绝 `desktop`（为 Electron Desktop 保留，不区分大小写，`dsh/src/args.ts:93-97`）以及非法名称（`""`、`.`、`..`、`node_modules`、含 `/` 或 `\` 的路径，`dsh-app-boot/src/profile.ts:195-201`） |
| `--from-default-profile <tpl>` | 用内置模板 `<tpl>` 的全新副本原子替换自定义 profile `<name>` | 拒绝以内置模板名作为目标名（不区分大小写，`dsh/src/profile-boot.ts:123-129`） |
| `--patch <path>`（可重复） | 在 profile 与 home 补丁层之后追加额外的 YAML patch-list 叠加层 | 按 argv 顺序应用（`dsh/src/args.ts:86,180`） |
| `--dump-config` | 打印合成后的 YAML 条目树（所有层 + `--patch`）并退出，不启动运行 | 首次使用时初始化 profile 目录；拒绝额外的应用参数（`dsh/src/args.ts:135-145`） |
| `--dump-default-config` | 仅打印 bundle 层（省略用户的 `cordis.patch.yml`、home 补丁与 `--patch`） | 拒绝同时传入 `--patch`（`dsh/src/args.ts:141-144`） |
| `--dump-config-schema` | 在不挂载树的情况下打印 profile 条目与补丁的 JSON Schema | 若 `x-cordis.complete` 为 false 则以非零退出码退出（`dsh/src/dump-config-schema.ts`） |
| `dsh plugin --profile <name> <pnpm-args...>` | 在 `$DSH_HOME/profiles/<name>` 内将参数原样转发给 `pnpm` | 首次使用时自动初始化 profile（若非内置模板则使用 `DEFAULT_PROFILE_BUNDLES = ['@deepseek-ai/dsh-base']`）；协调更新 `dsh.profile.bundles` 并检查 `engines.dsh` / 平台兼容性（`dsh-plugin-manager/src/operations.ts`） |
| `dsh plugin --profile <name> allow-version <pkg@ver> --dsh-version <exact> --accept-risk` | 在 `<profile>/.dsh-compatibility.json` 中授予精确版本兼容性豁免 | `dsh/src/plugin.ts:18-63` |
| `dsh plugin --profile <name> revoke-version <pkg@ver> --dsh-version <exact>` | 撤销精确版本豁免 | `dsh/src/plugin.ts:18-63` |
| `dsh plugin --profile <name> version-exemptions` | 以 JSON 格式打印当前生效的豁免列表 | `dsh/src/plugin.ts:33,49-53` |

### 2.2 应用专属 CLI 参数标志（通过 `ctx.cmdlineArgs`）

- **`headless`**（`dsh-headless/src/startup.ts:53-75`）：`--json`、`--session-id <id>`、`--permission-mode <preset>`、`--approval-policy <ask|never>`、`--add-dir <abs-path>`（可重复）、`[task...]`（`-` 表示从 stdin 读取）。
- **`web`**（`dsh-web-app/src/startup.ts:59-82`）：`--host <ip>`、`--port <num>`、`--no-open`、`--public-url <url>`、`--trusted-host <authority...>`、`--tls-cert <file>`、`--tls-key <file>`。

### 2.3 内置 Profile 模板（`dsh-official-bundles/src/bundles.ts:10-32`）

| Profile | 有序 `dsh.profile.bundles` | 运行界面 |
|---|---|---|
| `web` | `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']` | 本地 HTTP/WS 服务器 + 浏览器 Web UI |
| `headless` | `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless']` | 单次直接执行 Agent CLI（`stdout` 文本或 `--json` JSONL） |
| `acp` | `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-acp-app']` | 基于 stdio 的 Agent Client Protocol JSON-RPC |
| `sdk` | `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app']` | 基于 stdio 的 JSON-RPC SDK 宿主 |
| `sdk-preset` | `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app', '@deepseek-ai/dsh-sdk-preset']` | 附带 Agent 预设的 SDK 宿主 |
| `sdk-minimal` | `['@deepseek-ai/dsh-sdk-minimal']` | 独立极简 SDK 树（不包含 `dsh-base`） |
| `cua-mcp` | `['@deepseek-ai/dsh-cua-mcp']` | 独立 Computer-Use MCP 服务器 |

> **重要提示：** `0.3.0-rc.4` 中**没有内置 `tui` profile 模板**（尽管 `dsh/src/args.ts:106` 的 `HELP_EXAMPLES` 使用 `tui` 作为示例自定义 profile 名）。`desktop` 为 Electron Desktop 专用保留名。

官方可选 bundle（`OPTIONAL_BUNDLES`，`dsh-official-bundles/src/bundles.ts:67-87`）包括 `@deepseek-ai/dsh-experimental-tool-worktree`、`@deepseek-ai/dsh-experimental-ralph-bundle`、`@deepseek-ai/dsh-experimental-auto-review`、`@deepseek-ai/dsh-experimental-forge-bundle`、`@deepseek-ai/dsh-experimental-session-search`、`@deepseek-ai/dsh-experimental-liveshare`、`@deepseek-ai/dsh-session-auto-resume`、`@deepseek-ai/dsh-timeline`、`@deepseek-ai/dsh-client-ui-connectors`、`@deepseek-ai/dsh-client-ui-exec-host` 等。

---

## 3. 完整文件系统路径映射

### 3.1 `$DSH_HOME` 根目录（默认：`join(os.homedir(), '.dsh')`）

由 [`dsh-home-paths/src/index.ts:135-137`](../env/win/node_modules/@deepseek-ai/dsh-home-paths/src/index.ts) 中的 `resolveDshHome()` 解析：
- **优先级：** 显式配置参数 -> 非空（去空白后）的 `process.env.DSH_HOME` -> `join(os.homedir(), '.dsh')`。
- 空字符串或纯空白的 `DSH_HOME` 视为未设置（`dsh-home-paths/src/index.ts:108`）。
- 开头的 `~`、`~/`、`~\` 按 `os.homedir()` 展开（`dsh-home-paths/src/index.ts:87-91`）。

| `$DSH_HOME` 下的路径 | 归属 / 读取方 | 用途 |
|---|---|---|
| `profiles/<name>/package.json` | `dsh-app-boot/src/profile.ts:233-242` | Profile 清单（`dsh.profile.bundles`、pnpm 插件依赖） |
| `profiles/<name>/cordis.patch.yml` | `dsh-app-boot/src/profile.ts:44,243-244` | 单 profile 用户补丁层（在 `web` 模式下支持 HMR 热监听） |
| `profiles/<name>/cordis.yml` | `dsh/src/profile-boot.ts:87,197` | 每次启动或导出配置时重写的空 `[]` 根锚点文件 |
| `profiles/<name>/pnpm-workspace.yaml` | `dsh-app-boot/src/profile.ts:214-219,245-246` | `nodeLinker: hoisted`、`autoInstallPeers: false`、用户 `allowBuilds` |
| `profiles/<name>/node_modules/` | `dsh-plugin-manager`, `dsh-app-boot` | 安装或链接到该 profile 的外部插件 |
| `profiles/<name>/.plugin-manager/run.json` & `logs/operation-*/pnpm.log` | `dsh-plugin-manager/src/operations.ts:215,311-315` | 活跃 pnpm 运行记录与诊断日志 |
| `profiles/<name>/.dsh-compatibility.json` | `dsh-app-boot/src/profile-compatibility.ts` | 精确版本插件兼容性豁免记录 |
| `cordis.patch.yml` | `dsh/src/profile-boot.ts:72-74`, `dsh-app-boot/src/profile-context.ts:79` | 应用于**所有** profile 的 home 级补丁层（优先级高于单 profile 补丁） |
| `.env` | `dsh-app-boot/src/index.ts:261-282` | 用户级 dotenv 回退（优先级低于继承环境与 `<cwd>/.env`） |
| `.credentials.yaml` | `dsh-credentials-local/src/index.ts:61,90` | 带版本号（`version: 1`）的托管凭据存储（POSIX 上强制 `0600` 权限） |
| `.anonymous-user-id` | `dsh-anonymous-user-id/src/index.ts:29,69` | 用于反馈/遥测归属的随机 UUID v4 |
| `settings.yaml`（旧版 -> `settings.yaml.imported`） | `dsh-settings/src/index.ts:241-258` | 若存在则执行一次性迁移的旧配置源 |
| `sessions/` | `dsh-base/cordis.patch.yml:145`, `dsh-sdk-minimal/cordis.patch.yml:176` | 持久化的 JSONL/SQLite 会话日志 |
| `storages/` | `dsh-base/cordis.patch.yml:199` | JSON KV 域存储（projection 缓存、工作区等） |
| `logs/startup-*.log` | `dsh/src/startup-diagnostics.ts:58-59` | 启动失败诊断报告（`0600`） |
| `skills/` | `dsh-skill-filesystem/src/index.ts:382` | 用户 DSH 技能目录（优先级 rank `400`；跳过 `.system`） |
| `AGENTS.md` | `dsh-agent-instructions/src/files.ts:136-148,393-395` | 用户全局指令文件（在用户全局层中优先级最高） |
| `attachments/` & `cache/attachments/` | `dsh-attachment-local/src/index.ts:191-193` | 持久化附件与缩放后请求缓存 |
| `cache/<pkg>/` | `dsh-home-paths/src/index.ts:171-174`, `dsh-upstream-skills/src/index.ts:135-138`, `dsh-web-app/cordis.patch.yml:565` | 可重建缓存（上游 skills、聊天导入暂存等） |
| `state/exec-host-ssh/known_hosts` | `dsh-exec-host-ssh/src/index.ts:232` | 通过 `dshPath('state', ...)` 访问的 `state` 类文件 |
| `config/`, `data/`, `backup/` | `dsh-home-paths/src/index.ts:193,211-214` | 标准化的 `DshHomeCategory` 分类目录 |
| `llm-deepseek/files-v3.json` | `dsh-llm-deepseek/src/upload-index.ts:118` | DeepSeek Files API 上传索引 |
| `office-kit/outputs/` | `dsh-office-kit/src/index.ts:130` | Office 文档渲染输出目录 |
| `dsh-runtimes/dsh-primary-runtime` | `dsh-web-app/cordis.patch.yml:360` | 内置 Python/Node/pnpm 运行时解压目标目录 |
| `cua-mcp/workspace` | `dsh-cua-mcp/cordis.patch.yml:65,148` | 未设置 `DSH_CUA_WORKSPACE` 时的默认 CUA 工作区 |
| `speech-to-text/sensevoice` | `dsh-experimental-voice-input-bundle/cordis.patch.yml:10` | 语音模型数据根目录 |

### 3.2 `$DSH_AGENTS_HOME` 根目录（默认：`join(os.homedir(), '.agents')`）

由 [`dsh-home-paths/src/index.ts:27,78-80,151-153`](../env/win/node_modules/@deepseek-ai/dsh-home-paths/src/index.ts) 中的 `resolveAgentsHome()` 解析。**完全独立于 `DSH_HOME`！**

| `$DSH_AGENTS_HOME` 下的路径 | 读取方 | 用途 |
|---|---|---|
| `AGENTS.md` | `dsh-agent-instructions/src/config.ts:124`, `files.ts:141-142` | 跨 Agent 共享的用户全局指令（与 `$DSH_HOME/AGENTS.md` 去重） |
| `skills/` | `dsh-skill-filesystem/src/index.ts:201,383` | 跨 Agent 共享的用户技能目录（优先级 rank `500`） |

### 3.3 `$DSH_HOME` 之外的路径（直接调用 `os.homedir()`、`os.tmpdir()`、XDG 与外部工具）

| 路径 / 机制 | 源码出处 | 隔离缓解措施 |
|---|---|---|
| `~/.ssh/config` | `dsh-exec-host-ssh-config/src/index.ts:44,87`, `discover.ts:52` | 将 `HOME` / `USERPROFILE` 重定向至沙盒 home |
| `~/.claude.json` 或 `$CLAUDE_CONFIG_DIR/.claude.json` | `dsh-client-ui-connectors/src/import/claude-code.ts:69` | 将 `CLAUDE_CONFIG_DIR` 指向沙盒内（或取消设置并隔离 `HOME`/`USERPROFILE`） |
| `~/.codex/config.toml` 或 `$CODEX_HOME/config.toml` | `dsh-client-ui-connectors/src/import/codex.ts:66` | 将 `CODEX_HOME` 指向沙盒内（或取消设置并隔离 `HOME`/`USERPROFILE`） |
| `os.tmpdir()` 私有 `0700` 溢出目录 | `dsh-spill-local/src/index.ts:14,34-38,89` | 将 `TEMP`/`TMP`（Win）或 `TMPDIR`（WSL）重定向至沙盒内 |
| `~/.cache/dsh/daemon/...` | `dsh-exec-host-ssh/src/bootstrap/daemon.ts:117` | 隔离 `HOME`/`USERPROFILE` |
| `$XDG_DATA_HOME` / `~/.local/share` | `dsh-native-command/src/desktop-entry.ts:36` | 将 `XDG_DATA_HOME`、`XDG_CONFIG_HOME`、`XDG_CACHE_HOME`、`XDG_STATE_HOME` 全部指向沙盒内 |
| `pnpm` 全局 store / cache / rc（`~/.npmrc`、`PNPM_HOME`、`LOCALAPPDATA\pnpm`） | `dsh-plugin-manager/src/operations.ts:386`（调用 `pnpm`） | 将 `PNPM_HOME`、`npm_config_store_dir`、`npm_config_cache`、`npm_config_userconfig` 指向沙盒内；清除环境变量中的 `PNPM_*` / `npm_config_*` |

---

## 4. 详尽环境变量参考

已在 `env/win/node_modules/@deepseek-ai/*` 全部已安装包中核实。

### 4.1 核心 Harness 与运行时控制变量

| 变量名 | 默认值 / 语义 | 源码出处 |
|---|---|---|
| `DSH_HOME` | `~/.dsh`（会执行 trim；空值视为未设置） | `dsh-home-paths/src/index.ts:18,135` |
| `DSH_AGENTS_HOME` | `~/.agents`（会执行 trim；独立于 `DSH_HOME`） | `dsh-home-paths/src/index.ts:27,151` |
| `DSH_TELEMETRY_DISABLED` | **任意非空字符串**（包括 `'0'` 或 `'false'`）都会禁用 `session-telemetry-otel` | `dsh/src/profile-boot.ts:333`, `dsh-app-boot/src/profile-context.ts:52-55` |
| `DSH_TELEMETRY_MODE` | `'FEEDBACK_ONLY'` | `dsh-base/cordis.patch.yml:235` |
| `DSH_TELEMETRY_OTLP_URL` | `'https://dsh-otel-collector.deepseeksvc.com/v1/logs'` | `dsh-base/cordis.patch.yml:239` |
| `DSH_PRODUCT_ANALYTICS_OTLP_URL` | 未设置（可选的 Web 产品分析端点） | `dsh-web-app/cordis.patch.yml:51` |
| `DSH_PERMISSION_MODE` | `'workspace-write'`（`read-only` \| `workspace-write` \| `danger-full-access`） | `dsh-base/cordis.patch.yml:265,281`, `dsh-headless/cordis.patch.yml:35` |
| `DSH_BUNDLED_SKILL_DIR` | 可选内置技能根目录（当 `includeDefaultRoots: true` 时使用） | `dsh-skill-filesystem/src/index.ts:209` |
| `DSH_WEB_SEARCH_PROVIDER` | 按模型路由自动选择 | `dsh-web/src/index.ts:122` |
| `DSH_WEB_FETCH_PROVIDER` | `'http'`（在 `dsh-base` 中设置） | `dsh-web/src/index.ts:123` |
| `DSH_WEB_URL` | 对外公布的 Web UI 根 URL | `dsh-web-app/src/index.ts` |
| `DSH_PRIMARY_RUNTIME` | 可选内置 Python/Node/pnpm 负载路径 | `dsh-sdk-app/cordis.patch.yml:64-71`, `dsh-web-app/cordis.patch.yml:357-365` |
| `DSH_SYSTEM_PROMPT` | 由 `sdk-minimal` profile 使用 | `dsh-sdk-minimal/cordis.patch.yml:121` |
| `DSH_CONTEXT_WINDOW` | 在 `sdk-minimal` 中默认为 `1000000` | `dsh-sdk-minimal/cordis.patch.yml:33` |
| `DSH_MAX_TOKENS_AS_SUCCESS` | 在 `sdk` 中默认为 `true` | `dsh-sdk-app/cordis.patch.yml:25` |
| `DSH_CUA_WORKSPACE` / `DSH_CUA_CONSENT` | 由 `cua-mcp` profile 使用（默认 consent 为 `'elicit'`） | `dsh-cua-mcp/cordis.patch.yml:65,147-148` |
| `DSH_USER_AGENT_SUFFIX` | 由启动器写入 `dsh-profile/<encoded>` | `dsh/src/profile-boot.ts:283`, `dsh-llm/src/attribution.ts:47` |
| `DSH_SNAPSHOT` | `'replay'` 将 `cordis.yml` 替换为 `cordis.snapshot.yml`（直接 boot API） | `dsh-app-boot/src/index.ts:107-115` |
| `DSH_SESSION_LOG_ALLOW_CUSTOM_ENDPOINTS` | 启用自定义会话日志端点（仅限继承的进程环境） | `dsh-session-log-deepseek/src/index.ts:220` |
| `DSH_CLIENT_VERSION`, `DSH_CLIENT_COMMIT_HASH`, `DSH_CLIENT_GIT_DIRTY`, `DSH_CLIENT_TITLE`, `DSH_CLIENT_BUILD_PROFILE` | Web 客户端构建与显示元数据 | `dsh-web-app/cordis.patch.yml:50,58`, `dsh-client-ui-*` |
| `DSH_SPEECH_TOKEN`, `DSH_DIALOG_TITLE`, `DSH_SUBPROCESS_CONTROL`, `DSH_SUBPROCESS_RUNNER`, `DSH_PTC_RUNTIME_NODE` | 内部子进程/Worker IPC 标记 | `dsh-subprocess/src/control.ts`, `dsh-ptc-runtime-node/src/worker.ts` 等 |
| `CORDIS_SHARED` | 由 `cordis-plugin-loader` 解析为 JSON 并放入 `loader.envData` | `cordis-plugin-loader/src/index.ts:80-81` |
| `DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL`, `DEEPSEEK_SEARCH_BASE_URL`, `DEEPSEEK_FILES_API_TIMEOUT` | DeepSeek LLM / 搜索 / Files API 凭据与端点 | `dsh-deepseek-auth/src/index.ts`, `dsh-web-search-deepseek/src/index.ts`, `dsh-llm-deepseek/src/file-store.ts` |
| `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`（含小写） | 在首个插件挂载前安装到 `undici` 全局 dispatcher（小写优先于大写；回环地址 `localhost,127.0.0.1,::1,[::1]` 始终绕过代理） | `dsh/src/profile-boot.ts:288`, `dsh-http-proxy/src/policy.ts:33-54,113-116` |
| `LIVESHARE_*` | 实验性 liveshare 拥有者/调试配置 | `dsh-experimental-liveshare/cordis.patch.yml:7-13` |
| `CLAUDE_CONFIG_DIR`, `CODEX_HOME` | 外部 MCP 连接器导入源目录 | `dsh-client-ui-connectors/src/import/{claude-code,codex}.ts` |
| `TSX_TSCONFIG_PATH` | 由实验性 inspector bridge 转发 | `dsh-experimental-inspector/src/host/bridge/controller.ts:435` |
| `WSL_DISTRO_NAME`, `WSL_INTEROP` | 与 `os.release()` 共同用于检测 WSL（`isWsl()`） | `dsh-native-command/src/host-environment.ts:16-21` |

### 4.2 分层 `.env` 与凭据优先级（`dsh-app-boot` & `dsh-credentials-local`）

1. **通用环境变量分层（`dsh-app-boot/src/index.ts:261-282`）：**
   ```text
   inherited process.env  >  <invocation cwd>/.env  >  $DSH_HOME/.env
   ```
   - `loadLayeredEnv()` **首先**解析 `DSH_HOME`，在应用任何 `.env` 之前先解析校验两份文件，且绝不覆盖已存在的继承环境变量。
   - **仅启动引导变量拒绝规则（`dsh-app-boot/src/index.ts:139-199`）：** 任何 `.env` 文件均不得设置 `BOOTSTRAP_NAMES`（`PATH`、`HOME`、`USERPROFILE`、`SHELL`、`NODE_OPTIONS`、`NODE_PATH`、`NODE_EXTRA_CA_CERTS`、`LD_*`、`BASH_ENV`、`ENV`、`SHELLOPTS`、`BASHOPTS`、`PYTHON*`、`GIT_*`、`SSH_ASKPASS`、`EDITOR`、`VISUAL`、`PAGER`、`BROWSER`、`SSL_CERT_*`、`REQUESTS_CA_BUNDLE`、`CURL_CA_BUNDLE`、`NODE_TLS_REJECT_UNAUTHORIZED` 等）或 `BOOTSTRAP_PREFIXES`（`DSH_`、`XDG_`、`DYLD_`、`BASH_FUNC_`）。
   - **Home `.env` 唯一例外：** `$DSH_HOME/.env`（注意**不是** `<cwd>/.env`）允许设置代理变量（`HTTP_PROXY`、`HTTPS_PROXY`、`ALL_PROXY`、`NO_PROXY`，任意大小写）以及精确大小写的 `DEEPSEEK_BASE_URL` / `DEEPSEEK_SEARCH_BASE_URL`（`dsh-app-boot/src/index.ts:166-187`）。

2. **凭据优先级（`dsh-credentials-local/src/index.ts:5-10,638-646`）：**
   ```text
   $DSH_HOME/.credentials.yaml  >  inherited process.env  >  <invocation cwd>/.env  >  $DSH_HOME/.env
   ```
   *（注：`headless` 在 `dsh-headless/cordis.patch.yml:43-50` 中禁用了 `credentials`、`authorization` 与 `deepseek-account`，直接使用启动时的环境变量凭据。）*

3. **子进程环境变量清洗（`dsh-subprocess/src/index.ts:54-87` & `dsh-shell-env/src/index.ts:76-201`）：**
   - `scrubbedParentEnv()` 会从子进程环境中剥离所有匹配 `/KEY|PASSWORD|SECRET|TOKEN/i` 的键以及所有 `DSH_*` 键（不区分大小写）。
   - 随后模型 Shell 工具（`tool-bash`、`tool-pwsh`）仅注入受信任的 `ctx.shellEnv` 内置变量（`DSH_HOME`、`DSH_SHELL=1`、`DSH_NODE_EXECUTABLE`、`DSH_SESSION_ID`、`DSH_PROFILE`、`DSH_PROFILE_DIR`、`DSH_INSTALL_DIR`）以及已注册插件通过 `BashEnvContributor` 提供的键。

---

## 5. 项目级与父目录遍历规则

| 特性 | 遍历算法 | 读取内容 | 泄漏风险与规范 |
|---|---|---|---|
| **Dotenv**（`dsh-app-boot/src/index.ts:268`） | **无遍历**（仅限精确的 `cwd`） | `<cwd>/.env` 与 `$DSH_HOME/.env` | 绝不向上遍历 `cwd` 的父目录。 |
| **Agent 指令文件**（`dsh-agent-instructions/src/files.ts:278-293,392-436`） | 从 `cwd` **向上**查找 `projectRootMarkers`（默认 `['.git']`）。若直到文件系统根目录仍未找到标记，则 `projectRoot = cwd`。 | 用户全局：`$DSH_HOME/AGENTS.md`、`$DSH_AGENTS_HOME/AGENTS.md`。项目级（`projectRoot -> cwd`）：`AGENTS.md`、`CLAUDE.md`、`AGENTS.local.md`、`CLAUDE.local.md`（按目录/组依据去空白后的内容去重）。 | 若 `cwd` 的任意祖先目录中存在 `.git`，则从该祖先到 `cwd` 路径上的指令文件**都会被加载**！干净隔离测试必须确认工作区之上不存在祖先 `.git`（或在隔离测试目录内放置 `.git` 边界）。 |
| **文件系统 Skills**（`dsh-skill-filesystem/src/discover.ts:168-187`, `index.ts:59-71,363-390`） | 从 `cwd` **向上**查找 `.git`。若未找到，则 `projectRoot = cwd`。 | 优先级排序：`project-dsh`（`<projectRoot>/.dsh/skills`, 100）-> `project-agents`（`<projectRoot>/.agents/skills`, 200）-> `custom`（300）-> `user-dsh`（`$DSH_HOME/skills`, 400）-> `user-agents`（`$DSH_AGENTS_HOME/skills`, 500）-> `bundled`（`$DSH_BUNDLED_SKILL_DIR`）。 | 与指令文件相同的 `.git` 向上遍历规则。 |
| **插件兼容性预检**（`dsh-app-boot/src/compatibility-preflight.ts:52-60`） | 对文件路径插件（`--patch`），从插件文件 realpath **向上**查找最近的 `package.json`。 | 读取 `engines.dsh`（否则读取 `@deepseek-ai/dsh*` `peerDependencies`）。 | 每个本地插件目录**必须**包含自身的 `package.json` 并声明兼容的 `engines.dsh`，防止预检向上命中无关的工作区 `package.json`。 |

---

## 6. 零泄漏完全隔离检查清单（Windows 与 WSL）

每个隔离启动器（`scripts/dsh-win.ps1`、`scripts/dsh-wsl.sh`、`scripts/dsh-wsl.ps1`）**必须**满足以下全部 6 项控制要求：

1. **专用运行时二进制文件：**
   - 将隔离 Node `>=24.22.3`（如 `v24.24.0` LTS）+ 隔离 `@deepseek-ai/dsh@0.3.0-rc.4` + 隔离 `pnpm` 置于 `PATH` 最前方；剔除全局 `%APPDATA%\npm`、`%LOCALAPPDATA%\pnpm`、系统 Node，以及（WSL 下）`/mnt/<drive>` 路径。
2. **在设置沙盒变量前清洗外部环境变量：**
   - 取消设置所有 `DSH_*`、`XDG_*`、`PNPM_*`、`npm_config_*`、`CORDIS_*`、`LIVESHARE_*`（Windows 与 WSL 均按不区分大小写匹配），以及 `NODE_OPTIONS`、`NODE_PATH`、`NODE_EXTRA_CA_CERTS`、`TSX_TSCONFIG_PATH`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`COREPACK_HOME`。
   - 默认清洗 `DEEPSEEK_*`；仅当通过显式启动器开关允许时才透传（用于实时 LLM 测试）。
   - 在 WSL 上，还需通过 `/usr/bin/env -i` 清除跨 Win->WSL 边界的 `WSLENV` 与 Windows 用户环境（`USERPROFILE`、`APPDATA`、`LOCALAPPDATA`、`HOMEDRIVE`、`HOMEPATH`、`TEMP`、`TMP`、`USERNAME`）。
3. **显式固定两个 DSH 根目录：**
   - `DSH_HOME=<sandbox>/.dsh`
   - `DSH_AGENTS_HOME=<sandbox>/.agents`（强制要求 — 它独立于 `DSH_HOME`！）
   - `DSH_TELEMETRY_DISABLED=1`
4. **将 OS Home、XDG、临时目录、连接器与 pnpm 根目录固定至 `<sandbox>`：**
   - **Windows：** `USERPROFILE`、`HOME`、`HOMEDRIVE`/`HOMEPATH`、`APPDATA`、`LOCALAPPDATA`、`TEMP`、`TMP`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`PNPM_HOME`、`npm_config_{store_dir,cache,cache_dir,state_dir,userconfig,prefix}`（以及 `COREPACK_HOME`、`npm_config_globalconfig`）。
   - **WSL：** `HOME`、`XDG_{CONFIG,DATA,CACHE,STATE}_HOME`、`TMPDIR`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`COREPACK_HOME`、`PNPM_HOME`、`npm_config_{store_dir,cache,cache_dir,state_dir,userconfig,prefix}`。
5. **控制 `cwd` 与祖先目录边界：**
   - 确认测试目录之上的父目录不存在可造成泄漏的 `.git`、`.dsh`、`.agents` 或 `.env`。
6. **零泄漏验证协议：**
   - 在故意注入被污染的外部 `DSH_HOME` / `DSH_AGENTS_HOME` / `CORDIS_SHARED` / `DSH_TELEMETRY_DISABLED=0` 运行前后，分别快照 `C:\Users\<user>\.dsh`、`C:\Users\<user>\.agents`（及 WSL 真实 `~/.dsh`、`~/.agents`）的修改时间 mtime 与文件数量。
   - 确认 profile 与状态**仅**生成在 `<sandbox>/.dsh/profiles/...` 内，且用户全局目录保持字节级完全未改动。

---

## 7. Windows 与 WSL 平台差异（运行时与隔离）

| 维度 | Windows (`win32`) | WSL (`linux` + `isWsl() === true`) | 源码出处 |
|---|---|---|---|
| **默认 Shell 与工具** | `pwsh-sandbox` + `tool-pwsh`（禁用 `tool-bash`） | `bash-sandbox` + `tool-bash`（禁用 `tool-pwsh`） | `dsh-base/cordis.patch.yml:268-276,300-306` |
| **进程沙盒后端** | `windows-acl` 受限令牌运行器（工作区与私有临时目录 SID；部分强制：NTFS 硬链接与无限制读取） | Linux 链：优先 `bwrap`，回退至 Landlock（`@deepseek-ai/node-addon-system/landlock-run`）；若两者均不可用则 fail-closed 拒绝执行 | `dsh-sandbox-local/src/index.ts:1-22,88-132` |
| **Bundle 平台标识** | `'win32'` | 同时匹配 `'linux'` 与特殊 `'wsl'` 标识（通过 `WSL_DISTRO_NAME`、`WSL_INTEROP` 或含 `microsoft` 的 `os.release()` 判定） | `dsh-app-boot/src/bundle-platform.ts:27-35`, `dsh-native-command/src/host-environment.ts:16-21` |
| **凭据文件权限** | 跳过 `0600` 仅属主权限检查（`process.platform === 'win32'`） | 严格检查 `mode & 0o077 === 0`，否则拒绝启动 | `dsh-credentials-local/src/index.ts:127-146` |
| **文件系统 / 符号链接** | Profile 名按不区分大小写检查；并发目录重命名返回 `EPERM`；`canonicalizeWatchPath()` 避免 8.3 短名不匹配；Chokidar 关闭残留可能触发 `EPERM`（内部已处理）；NTFS junction/符号链接通过 `realpathSync.native` 解析 | 完整 POSIX 权限、符号链接与原子重命名；**必须将 `node_modules` 安装在原生 Linux ext4 上**（`$HOME/.lingshu-swarm-clean/`），绝不要放在 `/mnt/<drive>` 上（避免 DrvFs 权限/符号链接/性能故障） | `dsh/src/profile-boot.ts:122,147`, `dsh-home-paths/src/index.ts:42-64`, `dsh-app-boot/src/profile-resolution/legacy-links.ts:19-21`, `dsh-credentials-local/src/index.ts:626-633` |
| **进程树清理** | Win32 Job 对象（`dsh-win32-process`, `dsh-subprocess-local/src/windows-job.ts`） | POSIX 进程组（`kill(-pid, ...)`） | `dsh-subprocess-local/src/`, `dsh-plugin-manager/src/run-tree.ts` |
| **补丁文件相对路径** | `anchorInsertedPluginNames` 检查 `startsWith('./') \|\| startsWith('../')` — **必须始终使用正斜杠 `./`**，绝不能用 `.\`！ | 标准 POSIX `./` / `../` | `dsh-app-boot/src/index.ts:566-576` |
| **会话持久化目录** | 专用 `win32.ts` 暂存重命名辅助函数（长路径使用 `toNamespacedPath`） | 标准 POSIX `mkdir`/`rename` | `dsh-session-persistence-{jsonl,sqlite}/src/win32.ts` |
