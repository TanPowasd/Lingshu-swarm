# `dsh-smoke-plugin` — 最小化端到端冒烟测试 Bundle

面向 `@deepseek-ai/dsh@0.3.0-rc.4` 的零依赖、零网络、零 API Key 冒烟测试插件，用于实证验证以下能力：

1. **Bundle 发现与清单兼容性**（`package.json` 中的 `dsh.bundle`、`engines.dsh` 以及 `cordis.patch.yml` 补丁层合成）。
2. **斜杠命令注册与执行**（`ctx.commands.register` 注册 `/smoke`，以及持久化写入 `command/run` 与 `command/done` 会话事件）。
3. **自定义工具注册与 Hook 管线**（`ctx.tools.register` 注册 `smoke_ping`、`tools/pre-execute` 瀑布流拦截与 `tools/result` 观察者）。
4. **系统提示词注入**（`ctx.systemPrompt.section` 注入 `smoke:section`，并在 `ctx.systemPrompt.assemble` 中投影 `smoke_ping` 工具 schema）。
5. **运行时沙盒隔离性**（验证 `DSH_HOME`、`DSH_AGENTS_HOME`、`os.homedir()`、`os.tmpdir()`，并确保全局 `~/.dsh` 或 `~/.agents` 中的用户 skill 零泄露）。

## 在 Windows 洁净隔离环境中运行

```powershell
# 1. 将 bundle 安装到隔离的自定义 profile 并检查合成后的配置树
.\scripts\dsh-win.ps1 plugin --profile smoke-test add .\examples\smoke-plugin
.\scripts\dsh-win.ps1 smoke-test --dump-config

# 2. 执行实时自检（输出 SMOKE_RESULT={"ok":true,...} 并以退出码 0 结束）
.\scripts\dsh-win.ps1 smoke-test --smoke-self-test

# 3. 直接 --patch 叠加检查（不向 profile 安装 bundle）
.\scripts\dsh-win.ps1 headless --patch .\examples\smoke-plugin\cordis.patch.yml --dump-config

# 4. 完成后干净重置 Windows 沙盒
.\scripts\reset-win-env.ps1
```

## 在 WSL 洁净隔离环境中运行（`Ubuntu-24.04`）

```powershell
# 从 Windows PowerShell 执行（需先完成 WSL2 宿主机重启并运行 .\scripts\dsh-wsl.ps1 -Setup）：
.\scripts\dsh-wsl.ps1 plugin --profile smoke-test add ./examples/smoke-plugin
.\scripts\dsh-wsl.ps1 smoke-test --dump-config
.\scripts\dsh-wsl.ps1 smoke-test --smoke-self-test
.\scripts\dsh-wsl.ps1 headless --patch ./examples/smoke-plugin/cordis.patch.yml --dump-config
.\scripts\dsh-wsl.ps1 -Setup --reset-sandbox
```
