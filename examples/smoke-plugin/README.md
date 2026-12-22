# `dsh-smoke-plugin` — Minimal End-to-End Smoke Bundle

Zero-dependency, zero-network, zero-API-key smoke-test plugin for `@deepseek-ai/dsh@0.3.0-rc.4` that empirically verifies:

1. **Bundle discovery & manifest compatibility** (`package.json` `dsh.bundle`, `engines.dsh`, and `cordis.patch.yml` layer composition).
2. **Slash command registration & execution** (`ctx.commands.register` `/smoke` + durable `command/run` and `command/done` session events).
3. **Custom tool registration & hook pipeline** (`ctx.tools.register` `smoke_ping` + `tools/pre-execute` waterfall + `tools/result` observer).
4. **System prompt injection** (`ctx.systemPrompt.section` `smoke:section` + `smoke_ping` tool schema projection in `ctx.systemPrompt.assemble`).
5. **Runtime sandbox isolation** (`DSH_HOME`, `DSH_AGENTS_HOME`, `os.homedir()`, `os.tmpdir()`, and zero leaked user skills from global `~/.dsh` or `~/.agents`).

## Run on Clean Isolated Windows Environment

```powershell
# 1. Install bundle into an isolated custom profile & inspect composed tree
.\scripts\dsh-win.ps1 plugin --profile smoke-test add .\examples\smoke-plugin
.\scripts\dsh-win.ps1 smoke-test --dump-config

# 2. Execute live self-test (prints SMOKE_RESULT={"ok":true,...} and exits 0)
.\scripts\dsh-win.ps1 smoke-test --smoke-self-test

# 3. Direct --patch overlay check (without profile bundle installation)
.\scripts\dsh-win.ps1 headless --patch .\examples\smoke-plugin\cordis.patch.yml --dump-config

# 4. Reset Windows sandbox cleanly when done
.\scripts\reset-win-env.ps1
```

## Run on Clean Isolated WSL Environment (`Ubuntu-24.04`)

```powershell
# From Windows PowerShell (after WSL2 host reboot + .\scripts\dsh-wsl.ps1 -Setup):
.\scripts\dsh-wsl.ps1 plugin --profile smoke-test add ./examples/smoke-plugin
.\scripts\dsh-wsl.ps1 smoke-test --dump-config
.\scripts\dsh-wsl.ps1 smoke-test --smoke-self-test
.\scripts\dsh-wsl.ps1 headless --patch ./examples/smoke-plugin/cordis.patch.yml --dump-config
.\scripts\dsh-wsl.ps1 -Setup --reset-sandbox
```
