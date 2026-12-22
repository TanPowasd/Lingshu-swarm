# 洁净 WSL 运行时（`Ubuntu-24.04`）

面向 WSL（`Ubuntu-24.04`）的隔离、可复现 `@deepseek-ai/dsh@0.3.0-rc.4` 运行时，与 Windows 洁净环境在 `@deepseek-ai/dsh`（`0.3.0-rc.4`）和 Node.js（`v24.24.0` LTS，满足 `engines.node`：`^24.22.3 || >=26.13.1`）两个版本上保持严格一致。

## 当前宿主机状态

WSL2 实时验证已**通过（`2026-12-20`）**：
- `Ubuntu-24.04` 运行于 WSL2 内核 `Linux 6.6.87.2-microsoft-standard-WSL2 x86_64`。
- `.\scripts\dsh-wsl.ps1 -CheckOnly` 退出码为 `0`（`ready`）。
- 隔离的 Node.js `v24.24.0`（已通过 SHA-256 校验）、`pnpm@12.30.1` 与 `@deepseek-ai/dsh@0.3.0-rc.4` 均已部署在 `$HOME/.lingshu-swarm-clean/` 下，真实 `~/.dsh` 与 `~/.agents` 零污染（`ABSENT`）。
- `dsh-swarm` 已通过沙盒安装、`--dump-config`、实时 `dsh web`（`GET /` `200`、`dsh-swarm/client.js` `200`、未鉴权 RPC `401` / 鉴权 RPC `200`、未鉴权附件 `401`、`stderr=""`），以及原生 ext4 全量 Vitest 回归（`9/9` 套件、`92/92` 用例，耗时 `8.09s`）。

## 初始化与冒烟检查（新机器 / 重装）

1. 确保 WSL2 可用（在全新 Windows 宿主机上，于管理员权限 PowerShell 中执行 `wsl.exe --install --no-distribution` 并重启）。
2. 验证 WSL 预检并初始化隔离的 WSL 原生运行时：
   ```powershell
   .\scripts\dsh-wsl.ps1 -CheckOnly
   .\scripts\dsh-wsl.ps1 -Setup
   ```
3. 冒烟检查（零泄露、零网络请求）：
   ```powershell
   .\scripts\dsh-wsl.ps1 --version
   .\scripts\dsh-wsl.ps1 --help
   .\scripts\dsh-wsl.ps1 headless --dump-config
   ```
4. 将 `dsh-swarm` 安装至隔离沙盒运行时：
   ```bash
   # 在已预构建 lib/ 的 Windows /mnt/<drive> 仓库目录中运行（避免 win32-x64 esbuild 二进制冲突）：
   bash scripts/install-dsh-swarm-wsl.sh --skip-build

   # 在 WSL 原生 ext4 克隆目录中运行（安装开发依赖并在 Linux 原生构建）：
   cd ~/Lingshu-swarm/packages/dsh-swarm && npm install --no-package-lock --legacy-peer-deps && cd ../..
   bash scripts/install-dsh-swarm-wsl.sh
   ```

## WSL 内部目录布局（位于原生 ext4，严禁使用 `/mnt/.../node_modules`）

- `$HOME/.lingshu-swarm-clean/node/` — 隔离的 Node.js `v24.24.0` LTS（已通过官方 SHA-256 校验）
- `$HOME/.lingshu-swarm-clean/tools/` — 隔离的 `pnpm@12.30.1`（供 `dsh plugin` 使用）
- `$HOME/.lingshu-swarm-clean/runtime/` — 已安装的 `@deepseek-ai/dsh@0.3.0-rc.4`
- `$HOME/.lingshu-swarm-clean/sandbox-home/` — 隔离的 `HOME`、`DSH_HOME`（`.dsh`）、`DSH_AGENTS_HOME`（`.agents`）、`XDG_*`、`TMPDIR`、`PNPM_HOME`、`npm_config_*`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME` 与 `workspace/`

## 仅重置沙盒目录

```powershell
.\scripts\dsh-wsl.ps1 -Setup --reset-sandbox
```

## 可选桥接 / 启动器环境变量

- `LINGSHU_PASS_DEEPSEEK_ENV=1` — 将所有 `DEEPSEEK_*` 环境变量透传进沙盒（默认全部清除）。
- `LINGSHU_PASS_DEEPSEEK_API_KEY=1` — 向后兼容别名，仅透传 `DEEPSEEK_API_KEY`。
- `LINGSHU_ISOLATE_CWD=1` — 启动前切换工作目录到 `<sandbox-home>/workspace`，避免从调用方 `cwd` 向上扫描 `.git`。
- `LINGSHU_WSL_CLEAN_ROOT` — 覆盖隔离的 WSL 运行时根目录（默认：`<real HOME>/.lingshu-swarm-clean`，拒绝 `$REAL_HOME/.dsh`、`$REAL_HOME/.agents` 及其子路径；会自动导出以确保嵌套调用安全）。
