# Clean WSL Runtime (`Ubuntu-24.04`)

Isolated, reproducible `@deepseek-ai/dsh@0.3.0-rc.4` runtime for WSL (`Ubuntu-24.04`), aligned with the Windows clean environment on both `@deepseek-ai/dsh` (`0.3.0-rc.4`) and Node.js (`v24.24.0` LTS, satisfying `engines.node`: `^24.22.3 || >=26.13.1`).

## Current Host Status

Live WSL2 verification is **PASS (`2026-12-20`)**:
- `Ubuntu-24.04` runs on WSL2 kernel `Linux 6.6.87.2-microsoft-standard-WSL2 x86_64`.
- `.\scripts\dsh-wsl.ps1 -CheckOnly` exits `0` (`ready`).
- Isolated Node.js `v24.24.0` (SHA-256 verified), `pnpm@12.30.1`, and `@deepseek-ai/dsh@0.3.0-rc.4` are bootstrapped under `$HOME/.lingshu-swarm-clean/` with zero pollution of real `~/.dsh` or `~/.agents` (`ABSENT`).
- `dsh-swarm` passed sandbox install, `--dump-config`, live `dsh web` (`GET /` `200`, `dsh-swarm/client.js` `200`, RPC unauth `401` / auth `200`, artifact unauth `401`, `stderr=""`), and full native ext4 Vitest regression (`9/9` suites, `92/92` tests in `8.09s`).

## Bootstrap & Smoke-Check (New Machine / Re-Setup)

1. Ensure WSL2 is available (on a fresh Windows host, run `wsl.exe --install --no-distribution` in an elevated PowerShell and reboot).
2. Verify WSL preflight and bootstrap the isolated WSL-native runtime:
   ```powershell
   .\scripts\dsh-wsl.ps1 -CheckOnly
   .\scripts\dsh-wsl.ps1 -Setup
   ```
3. Smoke-check (zero-leak, zero-network):
   ```powershell
   .\scripts\dsh-wsl.ps1 --version
   .\scripts\dsh-wsl.ps1 --help
   .\scripts\dsh-wsl.ps1 headless --dump-config
   ```
4. Install `dsh-swarm` into the isolated sandbox runtime:
   ```bash
   # From a Windows /mnt/<drive> checkout with prebuilt lib/ (avoids win32-x64 esbuild binary):
   bash scripts/install-dsh-swarm-wsl.sh --skip-build

   # From a native WSL ext4 clone (install devDeps and build natively):
   cd ~/Lingshu-swarm/packages/dsh-swarm && npm install --no-package-lock --legacy-peer-deps && cd ../..
   bash scripts/install-dsh-swarm-wsl.sh
   ```

## Layout Inside WSL (ext4, never `/mnt/.../node_modules`)

- `$HOME/.lingshu-swarm-clean/node/` — Isolated Node.js `v24.24.0` LTS (SHA-256 verified)
- `$HOME/.lingshu-swarm-clean/tools/` — Isolated `pnpm@12.30.1` (used by `dsh plugin`)
- `$HOME/.lingshu-swarm-clean/runtime/` — Installed `@deepseek-ai/dsh@0.3.0-rc.4`
- `$HOME/.lingshu-swarm-clean/sandbox-home/` — Isolated `HOME`, `DSH_HOME` (`.dsh`), `DSH_AGENTS_HOME` (`.agents`), `XDG_*`, `TMPDIR`, `PNPM_HOME`, `npm_config_*`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, and `workspace/`

## Reset Sandbox Only

```powershell
.\scripts\dsh-wsl.ps1 -Setup --reset-sandbox
```

## Optional Bridge / Launcher Env Vars

- `LINGSHU_PASS_DEEPSEEK_ENV=1` — forward all `DEEPSEEK_*` env vars into the sandbox (scrubbed by default).
- `LINGSHU_PASS_DEEPSEEK_API_KEY=1` — backward-compatible alias to forward `DEEPSEEK_API_KEY` only.
- `LINGSHU_ISOLATE_CWD=1` — `cd` into `<sandbox-home>/workspace` to prevent upward `.git` scanning from caller cwd.
- `LINGSHU_WSL_CLEAN_ROOT` — override isolated WSL runtime root (default: `<real HOME>/.lingshu-swarm-clean`, rejects `$REAL_HOME/.dsh`, `$REAL_HOME/.agents`, and their subpaths; auto-exported for safe nested runs).
