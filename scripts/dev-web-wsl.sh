#!/usr/bin/env bash
# One-click isolated Web UI dev launcher for dsh-swarm in WSL2 / Linux.
# Mirrors scripts/dev-web-win.ps1 with strict sandbox isolation:
#   - Builds packages/dsh-swarm with the isolated Node.js runtime (unless --skip-build)
#   - Installs/updates dsh-swarm inside the isolated sandbox profile via scripts/dsh-wsl.sh (unless --skip-install)
#   - Launches `dsh --profile <name> --host <addr> --port <port>` inside the isolated sandbox
#   - NEVER reads or modifies the user's real ~/.dsh or ~/.agents directories
#   - Cleans up the child process group on EXIT/INT/TERM/HUP (zero lingering dsh/node daemons)
#
# Usage:
#   bash scripts/dev-web-wsl.sh [options]
#
# Options:
#   --port <0-65535>       Listen port for the isolated Web UI (default: 3188; 0 picks a free port)
#   --host <addr>          Bind IPv4/IPv6 literal passed to --host (default: 127.0.0.1)
#   --profile <name>       Isolated sandbox profile name (default: web; "desktop" is forbidden)
#   --build-only           Only build packages/dsh-swarm (skip install and launch)
#   --skip-build           Skip rebuilding packages/dsh-swarm
#   --skip-install         Skip running `dsh plugin --profile <name> add ./packages/dsh-swarm`
#   --no-open              Pass --no-open so no browser tab opens automatically
#   --pass-deepseek-env    Forward ambient DEEPSEEK_* vars into sandbox via LINGSHU_PASS_DEEPSEEK_ENV=1
#   --isolate-cwd          Run Web UI with cwd set to <sandbox-home>/workspace
#   --dry-run              Print exact commands that would be executed without modifying files or launching
#   -h, --help             Show this help

set -euo pipefail

PORT="3188"
HOST_ADDR="127.0.0.1"
PROFILE="web"
BUILD_ONLY=0
SKIP_BUILD=0
SKIP_INSTALL=0
NO_OPEN=0
PASS_DEEPSEEK_ENV=0
ISOLATE_CWD=0
DRY_RUN=0

usage() {
  sed -n '1,25p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --port)
      [ $# -ge 2 ] || { printf 'ERROR: --port requires an integer between 0 and 65535.\n' >&2; exit 1; }
      PORT="$2"
      shift 2
      ;;
    --port=*)
      PORT="${1#--port=}"
      shift
      ;;
    --host)
      [ $# -ge 2 ] || { printf 'ERROR: --host requires an IP or hostname literal.\n' >&2; exit 1; }
      HOST_ADDR="$2"
      shift 2
      ;;
    --host=*)
      HOST_ADDR="${1#--host=}"
      shift
      ;;
    --profile)
      [ $# -ge 2 ] || { printf 'ERROR: --profile requires a profile name.\n' >&2; exit 1; }
      PROFILE="$2"
      shift 2
      ;;
    --profile=*)
      PROFILE="${1#--profile=}"
      shift
      ;;
    --build-only)
      BUILD_ONLY=1
      shift
      ;;
    --skip-build)
      SKIP_BUILD=1
      shift
      ;;
    --skip-install)
      SKIP_INSTALL=1
      shift
      ;;
    --no-open)
      NO_OPEN=1
      shift
      ;;
    --pass-deepseek-env)
      PASS_DEEPSEEK_ENV=1
      shift
      ;;
    --isolate-cwd)
      ISOLATE_CWD=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      printf 'ERROR: Unknown option: %s\n' "$1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

# Validate port (0..65535).
if ! [[ "$PORT" =~ ^[0-9]+$ ]] || [ "$PORT" -lt 0 ] || [ "$PORT" -gt 65535 ]; then
  printf 'ERROR: Invalid --port "%s" (expected integer 0..65535).\n' "$PORT" >&2
  exit 1
fi

# Validate host literal non-empty and free of whitespace.
if [ -z "$HOST_ADDR" ] || [[ "$HOST_ADDR" =~ [[:space:]] ]]; then
  printf 'ERROR: Invalid --host "%s".\n' "$HOST_ADDR" >&2
  exit 1
fi

# Validate profile name and block reserved "desktop" profile.
if [ -z "$PROFILE" ] || [ "$PROFILE" = "." ] || [ "$PROFILE" = ".." ] || [ "$PROFILE" = "node_modules" ] || [[ "$PROFILE" == */* ]] || [[ "$PROFILE" == *\\* ]]; then
  printf 'ERROR: Invalid --profile "%s".\n' "$PROFILE" >&2
  exit 1
fi
if [ "${PROFILE,,}" = "desktop" ]; then
  printf 'ERROR: Profile "desktop" is reserved for Electron Desktop and cannot be launched by dev-web-wsl.sh.\n' >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PKG_DIR="$REPO_ROOT/packages/dsh-swarm"
BUILD_SCRIPT="$PKG_DIR/scripts/build.mjs"
DSH_WSL="$SCRIPT_DIR/dsh-wsl.sh"

# Resolve real Linux home from NSS first (consistent with scripts/dsh-wsl.sh).
REAL_HOME="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || true)"
if [ -z "$REAL_HOME" ]; then
  REAL_HOME="${HOME:-}"
fi
if [ -z "$REAL_HOME" ]; then
  printf 'ERROR: Cannot determine real Linux HOME.\n' >&2
  exit 1
fi

CLEAN_ROOT="${LINGSHU_WSL_CLEAN_ROOT:-$REAL_HOME/.lingshu-swarm-clean}"
case "$CLEAN_ROOT" in
  "$REAL_HOME"|"$REAL_HOME/"|"$REAL_HOME/.dsh"|"$REAL_HOME/.dsh/"|"$REAL_HOME/.dsh/"*|"$REAL_HOME/.agents"|"$REAL_HOME/.agents/"|"$REAL_HOME/.agents/"*|"/")
    printf 'ERROR: Refusing unsafe LINGSHU_WSL_CLEAN_ROOT=%s\n' "$CLEAN_ROOT" >&2
    exit 1
    ;;
esac

ISOLATED_NODE="$CLEAN_ROOT/node/bin/node"
SANDBOX_HOME="$CLEAN_ROOT/sandbox-home"
SANDBOX_DSH_HOME="$SANDBOX_HOME/.dsh"

if [ ! -f "$BUILD_SCRIPT" ]; then
  printf 'ERROR: dsh-swarm build script not found at %s\n' "$BUILD_SCRIPT" >&2
  exit 1
fi
if [ ! -x "$ISOLATED_NODE" ]; then
  printf 'ERROR: Isolated Node.js runtime not found at %s\n' "$ISOLATED_NODE" >&2
  printf 'Bootstrap WSL runtime first: bash env/wsl/setup-wsl.sh\n' >&2
  exit 1
fi
if [ ! -f "$DSH_WSL" ]; then
  printf 'ERROR: Isolated WSL launcher not found at %s\n' "$DSH_WSL" >&2
  exit 1
fi

printf '[dev-web-wsl] Isolated DSH_HOME: %s\n' "$SANDBOX_DSH_HOME"
printf '[dev-web-wsl] Real ~/.dsh and ~/.agents will NOT be read or modified.\n'
case "$REPO_ROOT" in
  /mnt/[a-zA-Z]/*)
    printf '[dev-web-wsl] TIP: Repo is on Windows /mnt/; worktrees on WSL auto-target native ext4, and cloning onto ext4 gives fastest pnpm/build I/O.\n'
    ;;
esac

# Track background child PID for guaranteed process-group teardown.
WEB_PID=""
cleanup() {
  local rc=$?
  trap - EXIT INT TERM HUP
  if [ -n "$WEB_PID" ] && kill -0 "$WEB_PID" 2>/dev/null; then
    kill -TERM -- "-$WEB_PID" 2>/dev/null || kill -TERM "$WEB_PID" 2>/dev/null || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      kill -0 "$WEB_PID" 2>/dev/null || break
      sleep 0.2
    done
    if kill -0 "$WEB_PID" 2>/dev/null; then
      kill -KILL -- "-$WEB_PID" 2>/dev/null || kill -KILL "$WEB_PID" 2>/dev/null || true
    fi
    wait "$WEB_PID" 2>/dev/null || true
  fi
  exit "$rc"
}
trap cleanup EXIT INT TERM HUP

# Step 1: Build packages/dsh-swarm using isolated Node.js.
if [ "$SKIP_BUILD" -eq 0 ]; then
  printf '[dev-web-wsl] Step 1/3: Building packages/dsh-swarm via %s\n' "$ISOLATED_NODE"
  if [ "$DRY_RUN" -eq 1 ]; then
    printf "  [DryRun] (cd '%s' && '%s' scripts/build.mjs)\n" "$PKG_DIR" "$ISOLATED_NODE"
  else
    if [ ! -d "$PKG_DIR/node_modules/esbuild" ]; then
      printf 'ERROR: Missing devDependencies in %s/node_modules. Run npm install --no-package-lock --legacy-peer-deps inside packages/dsh-swarm first.\n' "$PKG_DIR" >&2
      exit 1
    fi
    UNAME_M="$(uname -m)"
    case "$UNAME_M" in
      x86_64|amd64) ESBUILD_ARCH="linux-x64" ;;
      aarch64|arm64) ESBUILD_ARCH="linux-arm64" ;;
      *) ESBUILD_ARCH="linux-${UNAME_M}" ;;
    esac
    if [ ! -d "$PKG_DIR/node_modules/@esbuild/$ESBUILD_ARCH" ]; then
      printf 'ERROR: packages/dsh-swarm/node_modules is missing @esbuild/%s (likely installed from Windows on /mnt/).\n' "$ESBUILD_ARCH" >&2
      if [ -f "$PKG_DIR/lib/index.js" ] && [ -f "$PKG_DIR/lib/protocol.js" ] && [ -f "$PKG_DIR/lib/client.js" ]; then
        printf 'Prebuilt lib/{index,protocol,client}.js exist; re-run with --skip-build:\n' >&2
        printf '  bash scripts/dev-web-wsl.sh --profile %s --port %s --skip-build\n' "$PROFILE" "$PORT" >&2
      else
        printf 'Clone this repo to WSL-native ext4 and run: npm install --no-package-lock --legacy-peer-deps inside packages/dsh-swarm.\n' >&2
      fi
      exit 1
    fi
    BUILD_TMP="$SANDBOX_HOME/tmp"
    mkdir -p "$BUILD_TMP" 2>/dev/null || BUILD_TMP="${TMPDIR:-/tmp}"
    (cd "$PKG_DIR" && env -i \
      PATH="$(dirname "$ISOLATED_NODE"):/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
      HOME="$SANDBOX_HOME" \
      TMPDIR="$BUILD_TMP" \
      LANG="${LANG:-C.UTF-8}" \
      "$ISOLATED_NODE" scripts/build.mjs)
  fi
else
  printf '[dev-web-wsl] Step 1/3: Skipping build (--skip-build).\n'
fi

if [ "$BUILD_ONLY" -eq 1 ]; then
  printf '[dev-web-wsl] Build completed (--build-only). Exiting without install/launch.\n'
  exit 0
fi

# Step 2: Install/update dsh-swarm in isolated sandbox profile.
if [ "$SKIP_INSTALL" -eq 0 ]; then
  printf '[dev-web-wsl] Step 2/3: Installing/updating dsh-swarm in isolated profile "%s"\n' "$PROFILE"
  if [ "$DRY_RUN" -eq 1 ]; then
    printf "  [DryRun] (cd '%s' && bash '%s' plugin --profile '%s' add ./packages/dsh-swarm)\n" "$REPO_ROOT" "$DSH_WSL" "$PROFILE"
  else
    (cd "$REPO_ROOT" && LINGSHU_WSL_CLEAN_ROOT="$CLEAN_ROOT" bash "$DSH_WSL" plugin --profile "$PROFILE" add ./packages/dsh-swarm)
  fi
else
  printf '[dev-web-wsl] Step 2/3: Skipping plugin install (--skip-install).\n'
fi

# Step 3: Launch isolated dsh web UI.
WEB_ARGS=(--profile "$PROFILE" --host "$HOST_ADDR" --port "$PORT")
if [ "$NO_OPEN" -eq 1 ]; then
  WEB_ARGS+=(--no-open)
fi

printf '[dev-web-wsl] Step 3/3: Launching isolated dsh web UI on http://%s:%s\n' "$HOST_ADDR" "$PORT"
if [ "$PASS_DEEPSEEK_ENV" -eq 1 ]; then
  printf '  [dev-web-wsl] LINGSHU_PASS_DEEPSEEK_ENV=1 (forwarding DEEPSEEK_* into sandbox)\n'
else
  printf '  [dev-web-wsl] DEEPSEEK_* scrubbed (pass --pass-deepseek-env to forward ambient keys)\n'
fi

if [ "$DRY_RUN" -eq 1 ]; then
  ENV_PREFIX="LINGSHU_WSL_CLEAN_ROOT='$CLEAN_ROOT'"
  if [ "$PASS_DEEPSEEK_ENV" -eq 1 ]; then
    ENV_PREFIX="$ENV_PREFIX LINGSHU_PASS_DEEPSEEK_ENV=1"
  fi
  if [ "$ISOLATE_CWD" -eq 1 ]; then
    ENV_PREFIX="$ENV_PREFIX LINGSHU_ISOLATE_CWD=1"
  fi
  printf "  [DryRun] (cd '%s' && %s bash '%s' %s)\n" "$REPO_ROOT" "$ENV_PREFIX" "$DSH_WSL" "${WEB_ARGS[*]}"
  exit 0
fi

LAUNCH_ENV=("LINGSHU_WSL_CLEAN_ROOT=$CLEAN_ROOT")
if [ "$PASS_DEEPSEEK_ENV" -eq 1 ]; then
  LAUNCH_ENV+=("LINGSHU_PASS_DEEPSEEK_ENV=1")
else
  LAUNCH_ENV+=("LINGSHU_PASS_DEEPSEEK_ENV=0")
fi
if [ "$ISOLATE_CWD" -eq 1 ]; then
  LAUNCH_ENV+=("LINGSHU_ISOLATE_CWD=1")
else
  LAUNCH_ENV+=("LINGSHU_ISOLATE_CWD=0")
fi

# Start in its own session (setsid) so cleanup() terminates the entire child tree cleanly.
if command -v setsid >/dev/null 2>&1; then
  (cd "$REPO_ROOT" && exec env "${LAUNCH_ENV[@]}" setsid bash "$DSH_WSL" "${WEB_ARGS[@]}") &
else
  (cd "$REPO_ROOT" && exec env "${LAUNCH_ENV[@]}" bash "$DSH_WSL" "${WEB_ARGS[@]}") &
fi
WEB_PID=$!
set +e
wait "$WEB_PID"
CHILD_RC=$?
set -e
WEB_PID=""
exit "$CHILD_RC"
