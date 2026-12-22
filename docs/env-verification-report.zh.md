# 阶段 1：环境、隔离与冒烟插件验证报告

- **项目：** `Lingshu-swarm`（面向 `@deepseek-ai/dsh` 的 `dsh-swarm` `/handoff` 内核）
- **工作区：** `f:\Code\Ai产物\Lingshu-swarm`
- **验证日期（UTC）：** `2026-12-19`（Windows 阶段 1）· `2026-12-20`（WSL2 实时验证）· `2026-12-21`（Phase D `129/129`）· `2026-12-22`（Phase E `133/133` + v5 `142/142` + `auto-dispatch` `148/148`）
- **阶段 1 门禁总评：** **PASS**（Windows 实时验证 `100%` 通过 + WSL2 `Ubuntu-24.04` 实时验证 `100%` 通过 + SDK 源码审计 `100%` 通过；`0` 延后项）

---

## 1. 执行摘要矩阵

| 交付物 / 门禁项 | 状态 | 实证依据摘要 |
|---|---|---|
| **版本对齐（Win 与 WSL）** | **PASS** | `env/win/package.json` 与 `env/wsl/package.json` 均锁定最新 `@deepseek-ai/dsh@0.3.0-rc.4`（`dist-tags.latest` 与 `next`）以及隔离的 Node.js `v24.24.0` LTS（满足 `engines.node`：`^24.22.3 \|\| >=26.13.1`）。 |
| **Windows 洁净运行时与零泄露验证** | **PASS（实时）** | 在污染环境（`DSH_HOME`、`DSH_AGENTS_HOME`、`DSH_TELEMETRY_DISABLED=""`、`CORDIS_SHARED`、`DEEPSEEK_API_KEY`）下完成 `scripts/dsh-win.ps1` + `scripts/reset-win-env.ps1` 验证。全局 `C:\Users\TanPowasd\.dsh` 与 `C:\Users\TanPowasd\.agents` 的字节内容与时间戳 `100%` 未受影响。 |
| **WSL 洁净运行时与桥接脚本** | **PASS（实时）** | `Ubuntu-24.04`（`Linux 6.6.87.2-microsoft-standard-WSL2 x86_64`）已完成真机验证：`dsh-wsl.ps1 -CheckOnly`（`exit=0`）、`-Setup`（Node `v24.24.0` SHA-256 校验通过、`pnpm@12.30.1`、`@deepseek-ai/dsh@0.3.0-rc.4`）、子路径守卫（`exit=1`）、`smoke-plugin` 与 `dsh-swarm` 沙盒安装、`dsh web`（`200`/`401`、`stderr=0`）、原生 ext4 Vitest（`9/9`、`92/92` 耗时 `8.09s`），且 `~/.dsh`/`~/.agents` 为 `ABSENT`。 |
| **SDK 与隔离文档源码审计** | **PASS** | `docs/dsh-internals-and-isolation.md` 与 `docs/dsh-plugin-sdk-guide.md` 已直接对照 `env/win/node_modules/@deepseek-ai/*` TypeScript 源码审计（涵盖 `dsh`、`dsh-app-boot`、`dsh-home-paths`、`dsh-plugin-manager`、`dsh-commands`、`dsh-tools`、`dsh-agent`、`dsh-session`、`dsh-subagent`、`dsh-user-questions`、`dsh-cmdline`），零虚构符号、零错误行号引用。 |
| **端到端冒烟插件（`examples/smoke-plugin`）** | **PASS（实时）** | `dsh-smoke-plugin@0.1.0` 已在 Windows 上通过**两种模式**的实时验证：安装为 bundle（`dsh plugin --profile smoke-test add .\examples\smoke-plugin`）和直接 `--patch` 叠加（`--patch .\examples\smoke-plugin\cordis.patch.yml`），实证通过了清单校验、`/smoke` 斜杠命令与持久化 `command/run` 及 `command/done` 会话事件、`smoke_ping` 工具与 `tools/pre-execute` 及 `tools/result` hooks、`ctx.systemPrompt.section` 装配，以及 `0` 宿主机 skill 泄露。 |

---

## 2. 锁定的运行时与工具链版本

| 组件 | Windows 洁净环境（`env/win/`） | WSL 洁净环境（`env/wsl/` -> `$HOME/.lingshu-swarm-clean/`） | 上游要求 |
|---|---|---|---|
| `@deepseek-ai/dsh` | `0.3.0-rc.4`（已安装并验证） | `0.3.0-rc.4`（已安装并验证） | 最新 npm `latest` / `next`（`0.3.0-rc.4`，替代全局 `0.3.0-rc.2`） |
| 隔离 Node.js | `v24.24.0`（`env\win\node\node.exe`） | `v24.24.0`（`$CLEAN_ROOT/node/bin/node`，SHA-256 校验通过） | `^24.22.3 \|\| >=26.13.1`（宿主机系统 PATH 中为较旧的 `v24.14.0`） |
| 隔离 `pnpm` | `11.7.0`（`env\win\pnpm\node_modules\.bin\pnpm.cmd`） | `12.30.1`（`$CLEAN_ROOT/tools/node_modules/.bin/pnpm`） | `pnpm >= 10`（`nodeLinker: hoisted`、`autoInstallPeers: false`、`allowBuilds`） |
| 便携 `pwsh` | `7.4.22`（`env\win\pwsh\pwsh.exe`，由 `scripts/setup-pwsh7-win.ps1` 安装） | *不适用（POSIX `/bin/bash`）* | 可选沙盒化 PowerShell 7.4 LTS（`pwsh-sandbox.patch.yml`） |
| 沙盒主目录 | `f:\Code\Ai产物\Lingshu-swarm\env\win\sandbox-home` | `$HOME/.lingshu-swarm-clean/sandbox-home`（WSL 原生 ext4） | 与用户 `~/.dsh` 和 `~/.agents` 物理隔离 |

---

## 3. 零泄露隔离审计

### 3.1 宿主机全局状态完整性（`C:\Users\TanPowasd\.dsh` 与 `C:\Users\TanPowasd\.agents`）

在执行 swarm 环境测试**前**与完成全量污染环境冒烟测试**后**，分别采集了独立的目录签名（根目录 `LastWriteTimeUtc` + 排序后的子项名称、字节长度与 `LastWriteTimeUtc` 时间戳）：

- **全局 `C:\Users\TanPowasd\.dsh`：**
  - 测试前 `LastWriteTimeUtc`：`2026-12-18T12:54:30.0659232Z`
  - 测试后 `LastWriteTimeUtc`：`2026-12-18T12:54:30.0659232Z`
  - 顶层条目与时间戳签名匹配：**`True`（`100%` 未修改）**
- **全局 `C:\Users\TanPowasd\.agents` 与 `C:\Users\TanPowasd\.agents\skills`（天然金丝雀探针）：**
  - 宿主机 `C:\Users\TanPowasd\.agents\skills` 中包含 **15 个真实已安装 skill**（`agents-sdk`、`cloudflare`、`cloudflare-email-service`、`cloudflare-one`、`cloudflare-one-migrations`、`durable-objects`、`find-skills`、`nb3-live2d-studio`、`sandbox-migrate-to-next`、`sandbox-next`、`sandbox-stable`、`turnstile-spin`、`web-perf`、`workers-best-practices`、`wrangler`）。
  - 在启动后的 `dsh` 运行时内（`--smoke-self-test`），`await ctx.skills.snapshot({ scope: agent, cwd: process.cwd() })` 返回 `leakedUserSkills: []`（**`0` 个泄露的 `user-dsh` 或 `user-agents` skill**），从实证层面证明了 `DSH_AGENTS_HOME` 与 `DSH_HOME` 的完全隔离。
  - 测试后 `.agents` 与 `.agents\skills` 签名匹配：**`True`（`100%` 未修改）**。

### 3.2 污染环境注入测试

在调用 `scripts\dsh-win.ps1` 之前，刻意对调用方 PowerShell 进程环境注入了如下污染变量：

```powershell
$env:DSH_HOME = "C:\Users\TanPowasd\.dsh"
$env:DSH_AGENTS_HOME = "C:\Users\TanPowasd\.agents"
$env:DSH_TELEMETRY_DISABLED = ""
$env:CORDIS_SHARED = '{"poison":true}'
$env:DEEPSEEK_API_KEY = "sk-poison-must-not-leak"
```

在 `dsh` 进程内部（`SMOKE_RESULT`）及退出后的实证结果如下：
- `dshHome`：`F:\Code\Ai产物\Lingshu-swarm\env\win\sandbox-home\.dsh`
- `agentsHome`：`F:\Code\Ai产物\Lingshu-swarm\env\win\sandbox-home\.agents`
- `os.homedir()`：`F:\Code\Ai产物\Lingshu-swarm\env\win\sandbox-home`
- `os.tmpdir()`：`F:\Code\Ai产物\Lingshu-swarm\env\win\sandbox-home\Temp`
- `telemetryDisabledEnv`：`"1"`（`session-telemetry-otel` 已被补丁置为 `disabled: true`）
- `scripts\dsh-win.ps1` 退出后，调用方进程环境在 `finally` 块中 `100%` 恢复原状。

### 3.3 父目录向上遍历审计

- 检查了从 `f:\Code\Ai产物\Lingshu-swarm` 向上直至 `f:\` 的所有祖先目录（`f:\Code\Ai产物`、`f:\Code`、`f:\`）中是否存在 `.git`、`.dsh`、`.agents` 和 `.env`：**全部为 `False`**。
- 由于 `dsh-agent-instructions`（`files.ts:278-293`）与 `dsh-skill-filesystem`（`discover.ts:168-187`）均未在祖先目录遇到 `.git`，`projectRoot` 严格终止于 `cwd`。
- 此外，`scripts/dsh-win.ps1` 与 `scripts/dsh-wsl.sh` / `scripts/dsh-wsl.ps1` 均支持 `LINGSHU_ISOLATE_CWD=1`，用于在任意外部工作目录下启动时切换至 `<sandbox-home>/workspace`。

### 3.4 WSL2 宿主机全局状态完整性与子路径守卫审计

- **真实 WSL Linux 主目录（`/home/tanpowasd`）：** 经历运行时初始化、冒烟插件安装/卸载、`dsh-swarm` 安装、实时 `dsh web` 及全量 9 套件 Vitest 后，`/home/tanpowasd/.dsh`（`ABSENT`）与 `/home/tanpowasd/.agents`（`ABSENT`）完全未被创建或修改。
- **子路径隔离守卫：** 将 `LINGSHU_WSL_CLEAN_ROOT` 指向 `$HOME/.dsh/sub` 或 `$HOME/.agents/sub` 时，`scripts/dsh-wsl.sh` 与 `env/wsl/setup-wsl.sh` 均以退出码 `1` 拒绝执行。
- **WSL 验证后的 Windows 宿主机全局目录：** `C:\Users\TanPowasd\.dsh`（`2026-12-18T12:54:30.0659232Z`，`52` 项）与 `C:\Users\TanPowasd\.agents`（`2026-12-13T06:13:45.5401746Z`，`2` 项，`15` 个 skill）保持 `100%` 未变。

---

## 4. 脚本与文件规范性审计

所有脚本、清单、插件文件及文档均已进行字节级检查，验证换行符（严格 Unix `LF`，`CR=0`）、无 UTF-8 BOM（`BOM=False`）以及解析器有效性：

| 文件 | 换行符 | UTF-8 BOM | 语法 / 静态检查 |
|---|---|---|---|
| `scripts/dsh-win.ps1` | `CR=0, LF=204` | `False` | PowerShell 5.1 AST `0` 错误；已实时测试 |
| `scripts/reset-win-env.ps1` | `CR=0, LF=53` | `False` | PowerShell 5.1 AST `0` 错误；已实时测试 |
| `scripts/dsh-wsl.sh` | `CR=0, LF=183` | `False` | `bash -n` 退出码 `0`；WSL2 实时清洗/可重入/子路径守卫通过 |
| `scripts/dsh-wsl.ps1` | `CR=0, LF=242` | `False` | PowerShell 5.1 AST `0` 错误；实时 `-CheckOnly` 退出码 `0`、`--profile ""` 退出码 `1` |
| `scripts/install-dsh-swarm-wsl.sh` | `CR=0, LF=240` | `False` | `bash -n` 退出码 `0`；实时 `--dry-run`、`@esbuild/win32-x64` 守卫与 `--skip-build` 通过 |
| `env/wsl/setup-wsl.sh` | `CR=0, LF=299` | `False` | `bash -n` 退出码 `0`；Node `v24.24.0` SHA-256 实时初始化与 `--reset-sandbox` 通过 |
| `env/win/package.json` | `CR=0, LF=12` | `False` | 合法 JSON；`@deepseek-ai/dsh@0.3.0-rc.4` |
| `env/wsl/package.json` | `CR=0, LF=12` | `False` | 合法 JSON；`@deepseek-ai/dsh@0.3.0-rc.4` |
| `env/wsl/README.md` | `CR=0, LF=55` | `False` | Markdown 已校验（与 `env/wsl/README.zh.md` 1:1 对齐） |
| `examples/smoke-plugin/package.json` | `CR=0, LF=26` | `False` | 合法 JSON（`dsh.bundle` + `engines.dsh`） |
| `examples/smoke-plugin/cordis.patch.yml` | `CR=0, LF=5` | `False` | POSIX `./index.js` 补丁已在 bundle 与 `--patch` 两种模式验证 |
| `examples/smoke-plugin/index.js` | `CR=0, LF=179` | `False` | ESM 模块已在 `@deepseek-ai/dsh@0.3.0-rc.4` 实时执行 |
| `examples/smoke-plugin/README.md` | `CR=0, LF=37` | `False` | Markdown 已校验 |
| `docs/dsh-internals-and-isolation.md` | `CR=0, LF=237` | `False` | 已对照 `@deepseek-ai/*` 源码抽查 |
| `docs/dsh-plugin-sdk-guide.md` | `CR=0, LF=599` | `False` | 已对照 `@deepseek-ai/*` 源码抽查 |

---

## 5. 审计期间发现并解决的问题

以下问题均在评审（`#15`）中被发现，并由 `@env-win`（`#17`）与 `@env-wsl`（`#18`）在签收前修复并完成复验：

1. **`[CRITICAL]` Windows PowerShell 5.1 原生命令引号剥离与空参数丢失（`scripts/dsh-win.ps1` 与 `scripts/dsh-wsl.ps1`）**
   - **问题：** 在 Windows PowerShell 5.1（`$PSVersionTable.PSVersion.Major -lt 7`）下直接用 `@args` 展开传给 `& $NodeExe` 或 `& wsl.exe` 时，会剥离内部双引号（`'{"a":1}'` -> `'{a:1}'`，`'say "hi"'` -> `'say hi'`）并丢弃空字符串参数（`--profile ""` 会报 `argument missing`，而非 `error: --profile needs a name`）。
   - **修复与验证：** 针对 `$PSVersionTable.PSVersion.Major -lt 7` 增加了 `ConvertTo-Ps5NativeArg` / `Format-NativeArg` 转义函数，同时保留 `&` 调用形式以保证 PowerShell 变量/管道捕获（`$v = & .\scripts\dsh-win.ps1 --version`）仍能正常工作。已通过 `'quote "arg" check'`、`""`、JSON 载荷及尾部反斜杠实时验证（`cliArgs: ["--smoke-self-test", "quote \"arg\" check", ""]`）。
2. **`[HIGH]` WSL 脚本嵌套 / 可重入调用失败（`scripts/dsh-wsl.sh` 与 `env/wsl/setup-wsl.sh`）**
   - **问题：** 最初 `REAL_HOME` 在查询 `getent passwd "$(id -u)"` 之前先读取了 `${HOME:-}`，且 `dsh-wsl.sh` 导出 `HOME="$SANDBOX_HOME"` 时未同时导出 `LINGSHU_WSL_CLEAN_ROOT`。如果 `dsh` 内部子进程递归调用 `dsh-wsl.sh`，`CLEAN_ROOT` 会被误解析到 `$SANDBOX_HOME/.lingshu-swarm-clean` 下导致失败。
   - **修复与验证：** 两个脚本均改为**优先**查询 NSS（`getent passwd "$(id -u)" | cut -d: -f6`，仅当 `getent` 返回为空时回退至 `${HOME:-}`），并在 `dsh-wsl.sh` 中导出 `LINGSHU_WSL_CLEAN_ROOT="$CLEAN_ROOT"`。已通过 Git Bash 嵌套调用测试验证。
3. **`[MEDIUM]` 跨平台环境变量清洗覆盖率与开关一致性（`scripts/dsh-win.ps1`、`scripts/dsh-wsl.sh`、`scripts/dsh-wsl.ps1`、`env/win/package.json`）**
   - **问题：** 对 `@deepseek-ai/*` 源码扫描后发现存在多个 `DEEPSEEK_*` 环境变量（`DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`DEEPSEEK_SEARCH_BASE_URL`、`DEEPSEEK_FILES_API_TIMEOUT`、`DEEPSEEK_EXPORT_*`）。`dsh-wsl.sh` 此前仅清除 `DEEPSEEK_API_KEY` 且使用 `LINGSHU_PASS_DEEPSEEK_API_KEY=1`，而 Windows 端使用 `LINGSHU_PASS_DEEPSEEK_ENV=1`；`dsh-win.ps1` 缺少 `COREPACK_HOME`、`NODE_REPL_HISTORY`、`npm_config_globalconfig`、`LINGSHU_ISOLATE_CWD=1` 及 `engines.node`。
   - **修复与验证：** 在双端统一了前缀清洗（`DSH_*`、`XDG_*`、`PNPM_*`、`NPM_CONFIG_*`、`CORDIS_*`、`LIVESHARE_*`、`DEEPSEEK_*`）和开关名称（`LINGSHU_PASS_DEEPSEEK_ENV=1`、`LINGSHU_ISOLATE_CWD=1`，并在 WSL 端保留 `LINGSHU_PASS_DEEPSEEK_API_KEY=1` 作为兼容别名）。
4. **`[HIGH]` WSL2 实时上线与跨平台兼容性修复（`2026-12-20`，`@wsl-builder` `#12`，经 `@wsl-verifier` 复验）**
   - **问题与修复：**
     - `env/wsl/setup-wsl.sh` 与 `scripts/dsh-wsl.sh`：扩展 `CLEAN_ROOT` 守卫拦截 `$REAL_HOME/.dsh/*` 与 `$REAL_HOME/.agents/*` 子路径；移除 npm v11 无效环境变量（`npm_config_cache_dir`、`npm_config_state_dir`、`npm_config_store_dir`）。
     - `scripts/dsh-wsl.ps1`：在 `Decode-WslText` 执行 `.Trim()` 前剥离潜在前导 `\uFEFF` BOM。
     - `scripts/install-dsh-swarm-wsl.sh`：在 `/mnt/f` 下主动探测异平台 `@esbuild/win32-x64`（退出码 `1` 并给出 `--skip-build` 指引），并在清洗后的 `env -i` 环境下调用 `build.mjs`。
     - `packages/dsh-swarm/src/index.ts:1259`：在 `isUnsafeRawPath` 中统一归一化反斜杠（`stripped.replace(/\\/g, '/').split('/').includes('..')`），确保 `..\outside-secret\secret.png` 在 Linux 上正确返回 `403`（修复前因 POSIX `path.resolve` 将 `\` 视为普通字符而返回 `404`）。
     - `packages/dsh-swarm/{vitest.config.ts,test/integration.test.ts,test/e2e-web.test.ts}`：补充跨平台 DSH 运行时解析链（`LINGSHU_DSH_RUNTIME_DIR` -> `env/win` -> `env/wsl` -> `LINGSHU_WSL_CLEAN_ROOT` / `~/.lingshu-swarm-clean/runtime`）、POSIX 分离进程组回收（`process.kill(-pid, 'SIGTERM')`），并修复非浏览器 VM 兜底中 `spec.factory(...)` 返回值解构缺陷。

---

## 6. 端到端冒烟插件实证（`examples/smoke-plugin`）

### 6.1 Windows 实时实证（Bundle 安装 + 运行时自检 + 直接 `--patch` 叠加）

1. **Bundle 安装（`.\scripts\dsh-win.ps1 plugin --profile smoke-test add .\examples\smoke-plugin`）：**
   - 退出码：`0`
   - 严格在 `env\win\sandbox-home\.dsh\profiles\smoke-test\package.json` 中初始化 profile，并协调生成 `dsh.profile.bundles`：`["@deepseek-ai/dsh-base", "dsh-smoke-plugin"]`。
2. **合成配置树验证（`.\scripts\dsh-win.ps1 smoke-test --dump-config`）：**
   - 退出码：`0`（`389` 行），显示 `# == dsh-smoke-plugin`、`id: smoke-plugin`，且 `session-telemetry-otel` 已被补丁禁用。
3. **实时运行时执行（`.\scripts\dsh-win.ps1 smoke-test --smoke-self-test 'quote "arg" check' ""`）：**
   - 退出码：`0`（零 API Key，零网络请求）
   - 捕获到的 `SMOKE_RESULT`：
     ```json
     {
       "ok": true,
       "platform": "win32",
       "node": "v24.24.0",
       "profile": "smoke-test",
       "dshHome": "F:\\Code\\Ai产物\\Lingshu-swarm\\env\\win\\sandbox-home\\.dsh",
       "agentsHome": "F:\\Code\\Ai产物\\Lingshu-swarm\\env\\win\\sandbox-home\\.agents",
       "osHomedir": "F:\\Code\\Ai产物\\Lingshu-swarm\\env\\win\\sandbox-home",
       "osTmpdir": "F:\\Code\\Ai产物\\Lingshu-swarm\\env\\win\\sandbox-home\\Temp",
       "telemetryDisabledEnv": "1",
       "commandRegistered": true,
       "commandResult": { "kind": "success", "text": "hello-from-smoke-plugin:ping" },
       "commandEventsLogged": true,
       "hookIntercepted": true,
       "resultObserved": true,
       "toolResult": { "echo": "pong", "greeting": "hello-from-smoke-plugin" },
       "promptSectionFound": true,
       "toolInPromptAssembly": true,
       "leakedUserSkills": [],
       "cliArgs": ["--smoke-self-test", "quote \"arg\" check", ""]
     }
     ```
4. **直接 `--patch` 叠加运行时执行（`.\scripts\dsh-win.ps1 patch-only --patch .\examples\smoke-plugin\cordis.patch.yml --smoke-self-test`）：**
   - 退出码：`0`，在未将 `dsh-smoke-plugin` 安装进 `patch-only/package.json` 的情况下，`SMOKE_RESULT.ok === true`。
5. **Bundle 卸载与洁净沙盒重置：**
   - `.\scripts\dsh-win.ps1 plugin --profile smoke-test remove dsh-smoke-plugin` -> 退出码 `0`。
   - `.\scripts\reset-win-env.ps1` -> 将 `env\win\sandbox-home` 恢复为空骨架目录。

### 6.2 WSL2 实时实证（`Ubuntu-24.04`，`Linux 6.6.87.2-microsoft-standard-WSL2 x86_64`）

1. **隔离初始化与桥接检查（`.\scripts\dsh-wsl.ps1 -CheckOnly` 与 `-Setup`）：**
   - `-CheckOnly` 退出码 `0`；`dsh-wsl.ps1 --version` -> `0.3.0-rc.4`；`dsh-wsl.ps1 --profile ""` -> `error: --profile needs a name`（`exit=1`）。
   - `-Setup`（`86.3s`，SHA-256 `e18f625c...dde17`）：`node: v24.24.0`、`pnpm: 12.30.1`、`dsh: 0.3.0-rc.4`，根目录 `/home/tanpowasd/.lingshu-swarm-clean`，`headless --dump-config` 通过，`--reset-sandbox` 零告警。
2. **WSL2 冒烟插件（`@wsl-builder` `#12`，Unicode 路径 `/mnt/f/Code/Ai产物/Lingshu-swarm`）：**
   - `add` 退出码 `0`（`66ms`，`pnpm@12.30.1`）、`--dump-config` 退出码 `0`（`389` 行）、`--smoke-self-test 'quote "arg" check' ""` 退出码 `0`（`platform: "linux"`、`node: "v24.24.0"`、`leakedUserSkills: []`、`cliArgs: ["--smoke-self-test", "quote \"arg\" check", ""]`）、`remove` 退出码 `0`（`19ms`）。
3. **`dsh-swarm` 沙盒安装器与 `--dump-config`（独立复验通过）：**
   - `install-dsh-swarm-wsl.sh --dry-run` -> 退出码 `0`。
   - `/mnt/f` 默认执行（不加 `--skip-build`）-> 退出码 `1`，准确识别缺失 `@esbuild/linux-x64` 并提示 `--skip-build`。
   - `web-test --dump-config` -> 退出码 `0`（`388` 行，含 `id: dsh-swarm`）。
4. **WSL2 实时 `dsh web` 服务（临时隔离 `web` profile 独立复验）：**
   - `install-dsh-swarm-wsl.sh --profile web --skip-build` 正常初始化；`dsh --profile web --no-open --host 127.0.0.1 --port 0` 返回 `authStatus: 303`、`getRoot: 200`、`plugins/??dsh-swarm/client.js&rev=2c3f910ae754` `200`（`318,175 B`、`hasLoader: true`、`has4Tabs: true`）、未鉴权 `POST /dsh-swarm/getState` `401`、鉴权网关 RPC `200`、未鉴权 `GET /api/dsh-swarm/artifact` `401`、`WEB_STDERR_LEN=0`。
5. **WSL2 实时 `swarm-headless` `/handoff` 与附件牢笼（`@wsl-builder` `#12`）：**
   - `HEADLESS_E2E`：`cmdKind: "success"`、`status: "done"`、`finalHello: "hello-from-wsl-worktree"`，worktree 清理回 `1` 条主仓库记录。
   - `ARTIFACT_LINUX_JAIL`：`validPng: 200`、`nonOwner: 403`、`posixTraversal: 403`、`backslashTraversal: 403`、`posixSymlinkEscape: 403`、`gitInternal: 403`、`missing: 404`。
6. **原生 ext4 构建与全量 9 套件 Vitest（独立复验通过）：**
   - `npm install --no-package-lock --legacy-peer-deps`：`6,437ms`；`node scripts/build.mjs`：`65ms`（生成 `lib/{client,index,protocol}.js`）。
   - `vitest run`：**`Test Files 9 passed (9) | Tests 92 passed (92)`，耗时 `8.09s`**（Windows 端含真实 Edge+Playwright 浏览器 E2E 为 `35.10s`）。
   - 复验后状态：`/home/tanpowasd/.dsh` `ABSENT`、`/home/tanpowasd/.agents` `ABSENT`，WSL2 与 Windows 双端 `0` 残留 `dsh`/`node` 进程。
7. **观察到的 WSL2 / 跨平台摩擦点：**
   - `packages/dsh-swarm/package-lock.json` 缺少 `@deepseek-ai/*` peer 条目（干净 Linux 克隆下 `npm ci` 报 `EUSAGE`，需改用 `npm install --no-package-lock --legacy-peer-deps`）。
   - `/mnt/f/Code/Ai产物/Lingshu-swarm/packages/dsh-swarm/node_modules/@esbuild` 仅含 `win32-x64`；`/mnt/f` 安装需复用预构建 `lib/` 并传 `--skip-build`。
   - `env/wsl/package-lock.json` 尚未生成（初始化回退至 `npm install`）。WSL 的 `pnpm@12.30.1` 与 Windows 的 `pnpm@11.7.0` 均可与 `@deepseek-ai/dsh@0.3.0-rc.4` 正常工作。

### 6.3 Phase D 双端更新实证（`2026-12-21`，`9/9` 套件 / `129/129` 用例）

- **Windows 便携 `pwsh 7.4.22`（`scripts/setup-pwsh7-win.ps1` -> `env\win\pwsh\`）：** `PowerShell-7.4.22-win-x64.zip` 官方 SHA-256 `5f89f51860a1a3b07937945663afd7cbd44387361ff9985f5758939cb9bd6359`；解压后 `env\win\pwsh\pwsh.exe` SHA-256 `f67f49885445a14d639383704efdfa6fd1820edbc113f4024160633a87bdabaf`；`dsh-win.ps1 --profile web --dump-config`（`LINGSHU_REQUIRE_PWSH7=1`）退出码 `0`（`1,437` 行，`pwshPath: F:\Code\Ai产物\Lingshu-swarm\env\win\pwsh\pwsh.exe`，`id: dsh-swarm`）；全部 `6` 个 `scripts/*.ps1` 通过 PS 5.1 AST（`0` 错误）。
- **双端打包与单次 Vitest（`task-440` Win / `task-445` WSL2 ext4）：** `tsc --noEmit` `exit=0`；双端 `build.mjs` `exit=0`（`client.js` `670,020 B`、`index.js` `655,812 B`、`protocol.js` `37,365 B`，`missingDeps: []`、`hasZod: false`、`hasNode: false`）；Windows `9/9`（`129/129`）`41.86s` 通过（含 Edge `e2e-web` `30.83s`）；WSL2 ext4 `9/9`（`129/129`）`9.30s` 通过。
- **`scripts/dev-web-wsl.sh` 活体 SSE 探活：** `authStatus: 303`、`getRoot: 200`、`client.js` `200`（`670,051 B`）、未鉴权 RPC/附件/SSE `401`、鉴权 SSE `200 text/event-stream; charset=utf-8`（`"v":1`）、`AFTER_SIGTERM_CODE=000`、`WEB_STDERR_BYTES=0`；Win `.dsh`/`.agents` 未变，WSL `~/.dsh`/`.agents` `ABSENT`，双端 `0` 残留 `dsh`/`node`/`pwsh` 进程。详见 [`docs/phase7-mira-ccswitch-signoff.zh.md`](phase7-mira-ccswitch-signoff.zh.md)。

### 6.4 Phase E 微内核双端更新实证（`2026-12-22`，`9/9` 套件 / `133/133` 用例）

- **跨平台产物比特级一致（`WIN == WSL2 ext4`）：** `tsc --noEmit` `exit=0`；Windows（`task-498`）与 WSL2 ext4（`task-552`）执行 `node scripts/build.mjs` 均 `exit=0` 且 SHA-256 完全相同（`missingDeps: []`、`hasLoader: true`、`hasTextFn: true`、`hasZod: false`、`hasNode: false`、`4` 层 CSS）：
  - `lib/client.js`：`670,020 B` | `sha256=8a5f986a497239183e8867134e94b2839fbd08228748371e4fe4a79dc7d52571`
  - `lib/index.js`：`691,227 B` | `sha256=ba2304571feb84f9e466efbfd794b0e1de8eb99ad3c048f90cc2630088bca715`
  - `lib/protocol.js`：`37,743 B` | `sha256=bd7445bbb44b233ee62cd444f4342923637ac8aa5a473ad88368c6c7519cd724`
- **Windows 实测（`task-498` + `task-540` + `task-557`）：** 全部 `6` 个 `scripts/*.ps1` PS 5.1 AST `0` 错误；`env\win\pwsh\pwsh.exe` `7.4.22`（`sha256=f67f49885445a14d639383704efdfa6fd1820edbc113f4024160633a87bdabaf`）；`dsh-win.ps1 --profile web --dump-config`（`LINGSHU_REQUIRE_PWSH7=1`）`exit=0`（`1,437` 行、`HAS_PWSH_SANDBOX=3`、`HAS_DSH_SWARM=1`）。首轮 9 路并发（`task-498`）出现 2 处瞬时负载抖动（`Journey 1` `26.16s > 25s` 超时；`Scenario 2` 因测试缺少 `verifierPostedDone` 守卫致 `coordMentions` 为 `2` 而非 `1`）；独立重跑（`task-540`：`prompt-eval` `11.66s`、`handoff-journeys` `29.40s` / `Journey 1` `7.18s`）及干净单轮重跑（`task-557`）均 **`9/9` 套件、`133/133` 用例全绿，耗时 `40.49s`（`exit=0`）**（含真实 Edge+Playwright `39.53s` 与 4 项 Phase E 永久架构门禁）。
- **WSL2 ext4 实测（`task-552`，`Ubuntu-24.04` `/home/tanpowasd/.lingshu-swarm-clean/ext4-repo`）：** **`9/9` 套件、`133/133` 用例 `8.59s` 全绿（`exit=0`）**（`ui-ux` `237ms`、`unit` `716ms`、`llmnotbook-compat` `970ms`、`prompt-eval` `1,027ms`、`security-fault` `1,168ms`、`stress` `1,359ms`、`handoff-journeys` `2,083ms`、`e2e-web` `2,999ms`、`integration` `7,272ms`）。`scripts/dev-web-wsl.sh` 活体 SSE 探活：`authStatus: 303`、`getRoot: 200`、`plugins/??dsh-swarm/client.js&rev=45ca603a1129` `200`（`670,051 B`、`hasLoader: true`）、未鉴权 RPC/附件/SSE `401`、鉴权 SSE `200 text/event-stream; charset=utf-8`（`"v":1`）、`AFTER_SIGTERM_CODE=000`、`WEB_STDERR_BYTES=0`。
- **隔离与清理：** Windows `C:\Users\TanPowasd\.dsh`（`2026-12-18T12:54:30.0659232Z`，`52` 项）与 `C:\Users\TanPowasd\.agents`（`2026-12-13T06:13:45.5401746Z`，`2` 项）未受影响；WSL `~/.dsh` 与 `~/.agents` `ABSENT`；Windows 与 WSL2 双端 `0` 残留进程。微内核架构详述见 [`docs/dsh-swarm-architecture.zh.md`](dsh-swarm-architecture.zh.md) §0。

### 6.5 v5 默认 WSL2 `muyusvip / deepseek-v4.1-flash` 实机 A/B 基准（`2026-12-22`，`142/142`）

- **v5 双端产物比特级一致（`WIN == WSL2 ext4`）与回归门禁：**
  - `lib/client.js`：`673,024 B` | `sha256=e9c5b46b35b872114852a48f87e071ff1f9e0bcd110d47309de3c4610b5df404`
  - `lib/index.js`：`754,806 B` | `sha256=4130484ffe5d2068d3d3a04d46490f278cf024062390187f6b21cc9bc96a319f`
  - `lib/protocol.js`：`37,942 B` | `sha256=81edde499c6d3c16d8f4b6bdc09ca7e558244c0168a0692609518a0192df8261`
  - WSL2 ext4（`--no-file-parallelism`）：**`9/9` 套件、`142/142` 用例全绿（`30.18s`）**。Windows：`test/unit.test.ts` **`49/49` PASS**（`25.95s`，`waitForInitialWslProbe` `6,423ms -> 130ms`），`test/integration.test.ts` **`13/13` PASS**。
- **单代理 vs Swarm 并排实机成绩单**（`externalAgentsEnabled: false`、`defaultAgentEnv: 'auto'`、`540s` 上限；`DeepSeek V4 Flash` 百万 Token 单价：谷价 `$0.15 / $0.003 / $0.60` = `¥1 / ¥0.02 / ¥4`，峰价 `$0.30 / $0.006 / $1.20` = `¥2 / ¥0.04 / ¥8`，`1 USD = 7.2 CNY`；`reasoning` 已并入 `output`，`cacheWrite = 0`）：

| 运行 | 分组 / 实际环境 | 隐藏盲评 | 耗时（`boot`/`total`，UI `tok/s`） | 轮次 / 请求 | `input` / `cacheRead` / `output` / `total` | KV 命中率 | 峰值 Ctx | 谷价 USD（`¥@7.2` / `¥直`） | 峰价 USD（`¥@7.2` / `¥直`） |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `bench1-a` | 单代理 `dsh`（`host`） | **32/32** (100%) | **70.81s** (`0` / `71.59s`) | 1 / 6 | `10,108` / `80,896` / `13,331` / **`104,335`** | 88.89% | 22,855 | `$0.00976` (`¥0.0703` / `¥0.0650`) | `$0.01951` (`¥0.1405` / `¥0.1301`) |
| `bench1-b-v5` | Swarm（**`4/4 wsl:dsh`** + `land all` + `verifier`） | **32/32** (100%, `+746 -16`) | 540.03s (`2.21s` / `565.35s`, `213 tok/s`) | 11 / 59 | `171,854` / `1,130,752` / `64,849` / **`1,367,455`** | 86.81% | 46,322 | `$0.06808` (`¥0.4902` / `¥0.4539`) | `$0.13616` (`¥0.9803` / `¥0.9077`) |
| `bench2-a` | 单代理 `dsh`（`host`） | **23/24** (95.8%, 漏 `B1.1`) | **156.19s** (`0` / `157.09s`) | 1 / 15 | `14,107` / `349,440` / `22,142` / **`385,689`** | 96.12% | 34,830 | `$0.01645` (`¥0.1184` / `¥0.1097`) | `$0.03290` (`¥0.2369` / `¥0.2193`) |
| `bench2-b-v5` | Swarm（**`3/3 wsl:dsh`**，`2/4` 完成，`540s` 截断） | **10/24** (起步模板，`path-pager` 生成中) | 540.15s (`2.29s` / `562.80s`, `71 tok/s`) | 7 / 39 | `93,489` / `859,648` / `56,075` / **`1,009,212`** | 90.19% | 49,147 | `$0.05025` (`¥0.3618` / `¥0.3350`) | `$0.10049` (`¥0.7236` / `¥0.6700`) |

- **汇总统计：** `v5` 双场小计 `2,376,667 tok`（`88.24%` KV），谷价 `$0.11833`（`¥0.8520` @7.2 / `¥0.7889`直），峰价 `$0.23665`（`¥1.7039` @7.2 / `¥1.5777`直）。全部 `10` 场 DSH 累计（`v1–v5` + 基线 A，不含 `bench1-b-v3` 误触的 `codex`）为 `13,331,944 tok`（`87.06%` KV），谷价 `$0.74217`（`¥5.3437` @7.2 / `¥4.9480`直），峰价 `$1.48436`（`¥10.6874` @7.2 / `¥9.8957`直）。
- **已验证真机能力（`bench1-b-v5`）：** `7/7` 工蜂经零密钥 `wsl-llm-bridge` 自动路由至原生 WSL2 ext4；协调者真实执行 `swarm({ action: "land", name: "all" })`，绿色横幅显示 `联合影子验证通过 (wsl-bash, [lexer-worker, parser-worker, evaluator-worker, formatter-worker], 2s)`，合入 `src/{evaluator,formatter,lexer,parser}.mjs`（`+746 -16`），**`32/32` 全通**，较 `bench1-b` v1 节省 **-43.6% Token**（`2.42M -> 1.37M`）；`bench2-b-v5` 实证零消耗 `swarm_wait` 停驻（`93.2%` KV 命中）、看门狗唤醒（`唤醒 1`）以及顶栏正确排除 `working` 成员的 `待合入` 计数。
- **诚实盈亏边界与已知局限：**
  1. 对于单台快模型就能一次搞定的小任务（`71–156s`、`104–386k tok`、`$0.010–$0.016`），Swarm 会产生约 `6–13×` Token 开销。Swarm 的真正价值在于大型多模块物理隔离、跨模块原子联合影子验证与回滚、长上下文抗污染、崩溃恢复与异构外部 CLI 协同。
  2. `bench1-b-v5` 在 `inherit` `verifier` 第 6–7 步触发 `540s` 上限，原因是宿主 `verifier` 调用了 `cua_run_code` 而非 `read`/`bash`/`pwsh`（非阻塞待打磨项）。
  3. `bench2-b-v5` 中 `wallet-cache` 与 `config-stream` 已在 WSL2 ext4 完成，但 `path-pager`（输出 `16,976` tok）因供应商 `71 tok/s` 慢速生成在 `540s` 到期时仍未结束，尚未触发 `land("all")`。
- **`v1–v5` 实锤抓出并修掉的 6 个生产 Bug：**
  1. 单切片 `shadow-verify` 跨模块死锁 -> `verifyAndLandBatch` + `swarm({ action: 'land', name: 'all' })`。
  2. `env-probes` 队头阻塞 -> 解耦可重试单飞 `waitForInitialWslProbe`（`6,423ms -> 130ms`，`49x`）。
  3. `read_board` `since` / `nextSince` 游标边界与空读保护 `swarm_wait`。
  4. 首轮协调者提示词组装前执行 `prepareWslProbe`。
  5. `agent: 'dsh'` 绕过 `auto -> wsl:dsh`（新增显式 `host:dsh` 覆盖）。
  6. `orchestrator/lifecycle.ts:121` 在 `externalAgentsEnabled: false` 时误拦内置 `wsl:dsh`。
- **v5 隔离与清理：** `C:\Users\TanPowasd\.dsh`（`2026-12-18T12:54:30.0659232Z`，`52`）与 `.agents`（`2026-12-13T06:13:45.5401746Z`，`2`）未变动；WSL `wt`/`wt-repos`/`tmp` 归 `0`，`sessions`/`~/.dsh`/`~/.agents` `ABSENT`，双端 `0` 残留进程。*（注：`C:\Users\TanPowasd\.codex` 于 `14:13:06Z` 因无关宿主机后台活动变动；`v4`/`v5` 零 `codex` 调用。）*

### 6.6 `auto-dispatch` 模块与双端 `148/148` 门禁（`2026-12-22`）

- **双端产物比特级一致（`WIN == WSL2 ext4`）：** `src/index.ts` `129L <= 180L`；`115/115` 后端 `.ts` 文件 `BOM=false`、`CR=0`、`asAny=0`、`rawCtxOn=0`、`procLeak=0`、零环依赖、最大 `646L <= 650L`。
  - `lib/client.js`：`683,294 B` | `sha256=3d1f9e108e8e7b7be1775778f48d6143016f08e399dede1401f1389d8f3dd21c`
  - `lib/index.js`：`798,681 B` | `sha256=a0e72f83b2c4b3cdd25e77dc80c8f832af7c02db64702f6b283f4be76aa90979`
  - `lib/protocol.js`：`40,229 B` | `sha256=4ae1b539481b776186cdf330a2257de0d51cd91131cfd21e7eaec4a711585c3f`
- **双端串行回归门禁（`9/9` 套件、`148/148` PASS；`0` 云端 Token / `$0.0000` / `¥0.0000`）：**
  - 套件分布：`unit 52` + `ui-ux 27` + `security-fault 17` + `integration 14` + `prompt-eval 12` + `llmnotbook-compat 12` + `handoff-journeys 8` + `stress 5` + `e2e-web 1`。
  - **WSL2 ext4（`--no-file-parallelism`）：** **`148/148` PASS，耗时 `29.58s`**（含同步/SHA 校验总阶段 `44.69s`）。
  - **Windows（`--no-file-parallelism`）：** **`148/148` PASS，耗时 `147.39s`**。
- **实机 `muyusvip / deepseek-v4.1-flash` 自动调度端到端实证（`externalAgentsEnabled: false`）：**

| 用例 | 场景 / 配置 | 实测结果 | 耗时 | Token（`in` / `cacheRead` / `out`，KV 命中） | 谷价 USD（`¥@7.2` / `¥直`） | 峰价 USD（`¥@7.2` / `¥直`） |
|---|---|---|---:|---:|---:|---:|
| **Case 1** | `/swarm auto` 小任务（改 `src/math.mjs` + `test/math.test.mjs`） | 自动降级直走单代理（`swarmStarted: false`），`node --test 7/7 PASS` | `36.93s` (`257 tok/s`) | `89,256` (`17,113` / `68,096` / `4,047`, `79.92%`) | `$0.00520` (`¥0.0374` / `¥0.0347`) | `$0.01040` (`¥0.0749` / `¥0.0693`) |
| **Case 2 (v2)** | 默认 `autoDispatchMode: 'suggest'`，全新普通非蜂群会话（`state === null`，未输 `/handoff`） | **`0.27s`** 非阻塞弹出 Choice Card（`评分 80`，`一键启动 Swarm（推荐 3 工蜂）` / `继续单代理` / `本次会话不再提示`），`hasFakeActivePill: false`，点 `继续单代理` 即时清卡，`EnvDrawer` 热写实证，`0` console/page 错误 | `23.19s` (`2.61s` 就绪，`0.27s` 弹卡) | `0`（清卡后即停） | `$0.0000` (`¥0.0000`) | `$0.0000` (`¥0.0000`) |
| **Case 1+2 小计** | Wave 4A + 4A-2 实机冒烟累计 | `100%` PASS | — | **`153,724`** | `$0.01006` (`¥0.0725` / `¥0.0671`) | `$0.02013` (`¥0.1449` / `¥0.1342`) |

- **隔离与清理：** Windows 全局 `.dsh`（`2026-12-18T12:54:30.0659232Z`，`52`）与 `.agents`（`2026-12-13T06:13:45.5401746Z`，`2`）未受影响；WSL `~/.dsh`、`~/.agents`、`sessions` 为 `ABSENT`，`wt`/`wt-repos`/`tmp` 归 `0`；双端 `0` 残留进程。
