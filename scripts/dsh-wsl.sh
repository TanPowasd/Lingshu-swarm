#!/usr/bin/env bash
# Clean, zero-leak WSL launcher for the isolated @deepseek-ai/dsh runtime.
# Implements every isolation requirement verified against @deepseek-ai/dsh@0.3.0-rc.4:
#   - Scrubs all inherited DSH_*, LIVESHARE_*, NPM_CONFIG_*, PNPM_*, CORDIS_*, XDG_*, DEEPSEEK_* (case-insensitive)
#   - Scrubs TSX_TSCONFIG_PATH, WSLENV, Windows profile vars, CLAUDE_CONFIG_DIR, CODEX_HOME, NODE_EXTRA_CA_CERTS
#   - Redirects DSH_HOME, DSH_AGENTS_HOME, HOME, XDG_*, TMPDIR, PNPM_HOME, npm_config_*, CLAUDE_CONFIG_DIR, CODEX_HOME
#   - Sets DSH_TELEMETRY_DISABLED=1 and exports LINGSHU_WSL_CLEAN_ROOT for safe nested invocations
#   - Scrubs DEEPSEEK_* unless LINGSHU_PASS_DEEPSEEK_ENV=1 (or legacy LINGSHU_PASS_DEEPSEEK_API_KEY=1 for DEEPSEEK_API_KEY)
#   - Uses isolated WSL-native Node.js, pnpm, and @deepseek-ai/dsh under $REAL_HOME/.lingshu-swarm-clean
#   - Strips /mnt/<drive> entries from PATH so Windows binaries cannot leak into WSL execution
#
# Optional env vars:
#   LINGSHU_WSL_CLEAN_ROOT=path      Override isolated runtime root (default: <real HOME>/.lingshu-swarm-clean)
#   LINGSHU_PASS_DEEPSEEK_ENV=1      Preserve all DEEPSEEK_* vars from caller env (scrubbed by default)
#   LINGSHU_PASS_DEEPSEEK_API_KEY=1  Backward-compatible alias to preserve DEEPSEEK_API_KEY only
#   LINGSHU_ISOLATE_CWD=1            cd into <sandbox-home>/workspace (prevents upward .git scan in caller cwd)

set -euo pipefail

# Resolve real Linux home from NSS first (works under `env -i` AND prevents nested runs where HOME=sandbox-home).
REAL_HOME="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || true)"
if [ -z "$REAL_HOME" ]; then
  REAL_HOME="${HOME:-}"
fi
if [ -z "$REAL_HOME" ]; then
  printf 'ERROR: Cannot determine real Linux HOME for isolated dsh runtime.\n' >&2
  exit 1
fi

CLEAN_ROOT="${LINGSHU_WSL_CLEAN_ROOT:-$REAL_HOME/.lingshu-swarm-clean}"
case "$CLEAN_ROOT" in
  "$REAL_HOME"|"$REAL_HOME/"|"$REAL_HOME/.dsh"|"$REAL_HOME/.dsh/"|"$REAL_HOME/.dsh/"*|"$REAL_HOME/.agents"|"$REAL_HOME/.agents/"|"$REAL_HOME/.agents/"*|"/")
    printf 'ERROR: Refusing unsafe LINGSHU_WSL_CLEAN_ROOT=%s\n' "$CLEAN_ROOT" >&2
    exit 1
    ;;
esac

NODE_BIN_DIR="$CLEAN_ROOT/node/bin"
NODE_BIN="$NODE_BIN_DIR/node"
TOOLS_BIN_DIR="$CLEAN_ROOT/tools/node_modules/.bin"
DSH_BIN="$CLEAN_ROOT/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js"
SANDBOX_HOME="$CLEAN_ROOT/sandbox-home"

if [ ! -x "$NODE_BIN" ] || [ ! -f "$DSH_BIN" ]; then
  printf 'ERROR: Clean WSL runtime not bootstrapped at %s\n' "$CLEAN_ROOT" >&2
  printf 'Run setup-wsl.sh inside WSL Ubuntu-24.04 first:\n' >&2
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  printf '  bash "%s/../env/wsl/setup-wsl.sh"\n' "$SCRIPT_DIR" >&2
  exit 1
fi

# Capture explicit opt-ins before scrubbing.
PASS_DEEPSEEK_ENV="${LINGSHU_PASS_DEEPSEEK_ENV:-0}"
PASS_API_KEY="${LINGSHU_PASS_DEEPSEEK_API_KEY:-0}"
ISOLATE_CWD="${LINGSHU_ISOLATE_CWD:-0}"
declare -A SAVED_DEEPSEEK_VARS=()
HAS_SAVED_DEEPSEEK=0

if [ "$PASS_DEEPSEEK_ENV" = "1" ]; then
  for var_name in $(compgen -e); do
    upper="${var_name^^}"
    case "$upper" in
      DEEPSEEK_*)
        SAVED_DEEPSEEK_VARS["$var_name"]="${!var_name}"
        HAS_SAVED_DEEPSEEK=1
        ;;
    esac
  done
elif [ "$PASS_API_KEY" = "1" ] && [ -n "${DEEPSEEK_API_KEY+x}" ]; then
  SAVED_DEEPSEEK_VARS["DEEPSEEK_API_KEY"]="$DEEPSEEK_API_KEY"
  HAS_SAVED_DEEPSEEK=1
fi

# Dynamically unset all DSH_*, LIVESHARE_*, NPM_CONFIG_*, PNPM_*, CORDIS_*, XDG_*, DEEPSEEK_* (case-insensitive).
# compgen -e is bash built-in (immune to multiline env values and zero extra forks).
for var_name in $(compgen -e); do
  upper="${var_name^^}"
  case "$upper" in
    DSH_*|LIVESHARE_*|NPM_CONFIG_*|PNPM_*|CORDIS_*|XDG_*|DEEPSEEK_*)
      unset "$var_name" || true
      ;;
  esac
done

# Unset fixed ambient harness, Windows-leaked, connector, and Node override variables.
for fixed_var in \
  TSX_TSCONFIG_PATH \
  WSLENV \
  USERPROFILE \
  APPDATA \
  LOCALAPPDATA \
  HOMEDRIVE \
  HOMEPATH \
  TEMP \
  TMP \
  USERNAME \
  CLAUDE_CONFIG_DIR \
  CODEX_HOME \
  COREPACK_HOME \
  NODE_OPTIONS \
  NODE_PATH \
  NODE_EXTRA_CA_CERTS \
  NODE_REPL_HISTORY
do
  unset "$fixed_var" || true
done

# Ensure sandbox directory hierarchy exists.
mkdir -p \
  "$SANDBOX_HOME/.dsh" \
  "$SANDBOX_HOME/.agents" \
  "$SANDBOX_HOME/.config" \
  "$SANDBOX_HOME/.local/share/pnpm" \
  "$SANDBOX_HOME/.cache/pnpm" \
  "$SANDBOX_HOME/.local/state/pnpm" \
  "$SANDBOX_HOME/tmp" \
  "$SANDBOX_HOME/.pnpm-store" \
  "$SANDBOX_HOME/.npm-cache" \
  "$SANDBOX_HOME/.npm-global" \
  "$SANDBOX_HOME/.claude" \
  "$SANDBOX_HOME/.codex" \
  "$SANDBOX_HOME/.corepack" \
  "$SANDBOX_HOME/.ssh" \
  "$SANDBOX_HOME/workspace"
chmod 700 "$SANDBOX_HOME/.ssh" "$SANDBOX_HOME/tmp" 2>/dev/null || true
if [ ! -f "$SANDBOX_HOME/.npmrc" ]; then
  : > "$SANDBOX_HOME/.npmrc"
fi

# Sanitize PATH: remove /mnt/<drive> entries so Windows executables never leak into WSL.
FILTERED_PATH=""
IFS=':' read -r -a path_parts <<< "${PATH:-/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin}"
for part in "${path_parts[@]}"; do
  [ -n "$part" ] || continue
  case "$part" in
    /mnt/[a-zA-Z]/*|/mnt/[a-zA-Z]) continue ;;
  esac
  if [ -z "$FILTERED_PATH" ]; then
    FILTERED_PATH="$part"
  else
    FILTERED_PATH="${FILTERED_PATH}:$part"
  fi
done
if [ -z "$FILTERED_PATH" ]; then
  FILTERED_PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
fi

# Export strict sandbox environment (per @deepseek-ai/dsh@0.3.0-rc.4 isolation checklist).
export PATH="$NODE_BIN_DIR:$TOOLS_BIN_DIR:$FILTERED_PATH"
export HOME="$SANDBOX_HOME"
export DSH_HOME="$SANDBOX_HOME/.dsh"
export DSH_AGENTS_HOME="$SANDBOX_HOME/.agents"
export DSH_TELEMETRY_DISABLED=1
export XDG_CONFIG_HOME="$SANDBOX_HOME/.config"
export XDG_DATA_HOME="$SANDBOX_HOME/.local/share"
export XDG_CACHE_HOME="$SANDBOX_HOME/.cache"
export XDG_STATE_HOME="$SANDBOX_HOME/.local/state"
export TMPDIR="$SANDBOX_HOME/tmp"
export PNPM_HOME="$SANDBOX_HOME/.local/share/pnpm"
export LINGSHU_WSL_CLEAN_ROOT="$CLEAN_ROOT"
export npm_config_store_dir="$SANDBOX_HOME/.pnpm-store"
export npm_config_cache="$SANDBOX_HOME/.npm-cache"
export npm_config_cache_dir="$SANDBOX_HOME/.cache/pnpm"
export npm_config_state_dir="$SANDBOX_HOME/.local/state/pnpm"
export npm_config_userconfig="$SANDBOX_HOME/.npmrc"
export npm_config_globalconfig="/dev/null"
export npm_config_prefix="$SANDBOX_HOME/.npm-global"
export CLAUDE_CONFIG_DIR="$SANDBOX_HOME/.claude"
export CODEX_HOME="$SANDBOX_HOME/.codex"
export COREPACK_HOME="$SANDBOX_HOME/.corepack"
export LANG="${LANG:-C.UTF-8}"

if [ "$HAS_SAVED_DEEPSEEK" -eq 1 ]; then
  for var_name in "${!SAVED_DEEPSEEK_VARS[@]}"; do
    export "${var_name}=${SAVED_DEEPSEEK_VARS[$var_name]}"
  done
fi

if [ "$ISOLATE_CWD" = "1" ]; then
  cd "$SANDBOX_HOME/workspace"
fi

exec "$NODE_BIN" "$DSH_BIN" "$@"
