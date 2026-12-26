#!/usr/bin/env bash
# Opt-in WSL / Linux installer for dsh-swarm.
# Mirrors scripts/install-dsh-swarm-win.ps1:
#   --target sandbox (default): isolated runtime via scripts/dsh-wsl.sh (never touches real ~/.dsh)
#   --target global  (opt-in):  user's real dsh CLI on PATH (requires confirmation unless --yes)
#   --profile <name>            target profile name (default: web)
#   --skip-build                skip running packages/dsh-swarm/scripts/build.mjs
#   --dry-run                   print exact commands and paths without building or writing
#   --yes, -y                   skip interactive confirmation for --target global

set -euo pipefail

TARGET="sandbox"
PROFILE="web"
SKIP_BUILD=0
DRY_RUN=0
ASSUME_YES=0

usage() {
  cat <<'EOF'
Usage: bash scripts/install-dsh-swarm-wsl.sh [options]

Options:
  --target <sandbox|global>  Install target (default: sandbox; global requires explicit opt-in)
  --profile <name>           Target dsh profile name (default: web)
  --skip-build               Skip rebuilding packages/dsh-swarm
  --dry-run                  Print exact commands and paths without modifying anything
  --yes, -y                  Skip confirmation prompt for --target global
  -h, --help                 Show this help
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --target)
      [ $# -ge 2 ] || { printf 'ERROR: --target requires sandbox or global.\n' >&2; exit 1; }
      TARGET="$2"
      shift 2
      ;;
    --target=*)
      TARGET="${1#--target=}"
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
    --skip-build)
      SKIP_BUILD=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --yes|-y)
      ASSUME_YES=1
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

case "$TARGET" in
  sandbox|global) ;;
  *)
    printf 'ERROR: Invalid --target "%s" (expected sandbox or global).\n' "$TARGET" >&2
    exit 1
    ;;
esac

if [ -z "$PROFILE" ] || [ "$PROFILE" = "." ] || [ "$PROFILE" = ".." ] || [ "$PROFILE" = "node_modules" ] || [[ "$PROFILE" == */* ]] || [[ "$PROFILE" == *\\* ]]; then
  printf 'ERROR: Invalid --profile "%s".\n' "$PROFILE" >&2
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
CLEAN_ROOT="${LINGSHU_WSL_CLEAN_ROOT:-${REAL_HOME:+$REAL_HOME/.lingshu-swarm-clean}}"
ISOLATED_NODE="${CLEAN_ROOT:+$CLEAN_ROOT/node/bin/node}"

if [ ! -f "$BUILD_SCRIPT" ]; then
  printf 'ERROR: dsh-swarm build script not found at %s\n' "$BUILD_SCRIPT" >&2
  exit 1
fi

BUILD_NODE=""
if [ -n "$ISOLATED_NODE" ] && [ -x "$ISOLATED_NODE" ]; then
  BUILD_NODE="$ISOLATED_NODE"
elif [ "$TARGET" = "global" ] && command -v node >/dev/null 2>&1; then
  BUILD_NODE="$(command -v node)"
fi

if [ "$TARGET" = "sandbox" ]; then
  SANDBOX_DSH_HOME="${CLEAN_ROOT:-<unresolved>}/sandbox-home/.dsh"
  printf '[install-wsl] Target: SANDBOX (isolated, safe default)\n'
  printf '[install-wsl] DSH_HOME: %s\n' "$SANDBOX_DSH_HOME"
  printf '[install-wsl] Profile:  %s\n' "$PROFILE"
  printf '[install-wsl] Real ~/.dsh will NOT be touched.\n'
  EXACT_INSTALL_CMD="bash \"$DSH_WSL\" plugin --profile $PROFILE add ./packages/dsh-swarm"
  EXACT_UNINSTALL_CMD="bash \"$DSH_WSL\" plugin --profile $PROFILE remove dsh-swarm"
else
  GLOBAL_DSH_HOME="${DSH_HOME:-${REAL_HOME:-~}/.dsh}"
  printf '[install-wsl] Target: GLOBAL (explicit opt-in — modifies real dsh profile)\n'
  printf '[install-wsl] DSH_HOME:   %s\n' "$GLOBAL_DSH_HOME"
  printf '[install-wsl] Profile:    %s\n' "$PROFILE"
  printf '[install-wsl] Target dir: %s/profiles/%s\n' "$GLOBAL_DSH_HOME" "$PROFILE"
  if [ "${PROFILE,,}" = "desktop" ]; then
    printf '[install-wsl] WARNING: Ensure DeepSeek Harness Desktop is fully quit before modifying the desktop profile.\n' >&2
  fi
  EXACT_INSTALL_CMD="dsh plugin --profile $PROFILE add ./packages/dsh-swarm"
  EXACT_UNINSTALL_CMD="dsh plugin --profile $PROFILE remove dsh-swarm"
fi

case "$REPO_ROOT" in
  /mnt/[a-zA-Z]/*)
    printf '[install-wsl] TIP: Repo is on a Windows /mnt/ drive; for fastest pnpm/node_modules I/O in WSL, consider cloning onto native ext4 (e.g. ~/Lingshu-swarm).\n'
    ;;
esac

printf '[install-wsl] Install command:   %s\n' "$EXACT_INSTALL_CMD"
printf '[install-wsl] Uninstall command: %s\n' "$EXACT_UNINSTALL_CMD"

if [ "$DRY_RUN" -eq 1 ]; then
  printf '[install-wsl] --- DRY RUN (no build, no writes) ---\n'
  if [ "$SKIP_BUILD" -eq 0 ]; then
    printf "  [DryRun] (cd '%s' && '%s' scripts/build.mjs)\n" "$PKG_DIR" "${BUILD_NODE:-<missing node>}"
  fi
  printf "  [DryRun] (cd '%s' && %s)\n" "$REPO_ROOT" "$EXACT_INSTALL_CMD"
  if [ "$TARGET" = "global" ]; then
    if command -v dsh >/dev/null 2>&1; then
      printf '  [DryRun] Detected global dsh CLI: %s\n' "$(command -v dsh)"
    else
      printf '  [DryRun] NOTE: Global dsh CLI not currently found on PATH.\n'
    fi
  else
    if [ -f "$DSH_WSL" ]; then
      printf '  [DryRun] Isolated launcher scripts/dsh-wsl.sh: found\n'
    else
      printf '  [DryRun] Isolated launcher scripts/dsh-wsl.sh: MISSING\n'
    fi
  fi
  exit 0
fi

if [ "$TARGET" = "sandbox" ] && [ ! -f "$DSH_WSL" ]; then
  printf 'ERROR: Isolated launcher not found at %s\n' "$DSH_WSL" >&2
  exit 1
fi

if [ "$TARGET" = "global" ]; then
  if ! command -v dsh >/dev/null 2>&1; then
    printf 'ERROR: Global dsh command not found on PATH. Install @deepseek-ai/dsh or use --target sandbox.\n' >&2
    exit 1
  fi
  if [ "$ASSUME_YES" -eq 0 ]; then
    if [ ! -t 0 ]; then
      printf 'ERROR: Refusing non-interactive global install without --yes.\n' >&2
      exit 1
    fi
    printf '\n'
    read -r -p "Type 'yes' to install dsh-swarm into your REAL dsh profile '$PROFILE': " CONFIRM
    if [ "$CONFIRM" != "yes" ]; then
      printf '[install-wsl] Aborted by user. No changes were made.\n'
      exit 0
    fi
  fi
fi

if [ "$SKIP_BUILD" -eq 0 ]; then
  if [ -z "$BUILD_NODE" ]; then
    printf 'ERROR: No usable Node.js runtime found to build packages/dsh-swarm (expected %s).\n' "${ISOLATED_NODE:-<isolated node>}" >&2
    printf 'Run env/wsl/setup-wsl.sh inside WSL first, or pass --skip-build if lib/ is prebuilt.\n' >&2
    exit 1
  fi
  if [ ! -d "$PKG_DIR/node_modules/esbuild" ]; then
    printf 'ERROR: Missing devDependencies in %s/node_modules. Run npm install --legacy-peer-deps inside packages/dsh-swarm first.\n' "$PKG_DIR" >&2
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
    if [ -f "$PKG_DIR/lib/index.js" ] && [ -f "$PKG_DIR/lib/platform.js" ] && [ -f "$PKG_DIR/lib/client.js" ]; then
      printf 'Prebuilt lib/{index,platform,client}.js exist; re-run with --skip-build:\n' >&2
      printf '  bash scripts/install-dsh-swarm-wsl.sh --target %s --profile %s --skip-build\n' "$TARGET" "$PROFILE" >&2
    else
      printf 'Clone this repo to WSL-native ext4 and run: npm install --no-package-lock --legacy-peer-deps inside packages/dsh-swarm.\n' >&2
    fi
    exit 1
  fi
  SANDBOX_HOME="${CLEAN_ROOT:+$CLEAN_ROOT/sandbox-home}"
  BUILD_TMP="${SANDBOX_HOME:-${TMPDIR:-/tmp}}/tmp"
  mkdir -p "$BUILD_TMP" 2>/dev/null || BUILD_TMP="${TMPDIR:-/tmp}"
  printf '[install-wsl] Building packages/dsh-swarm with %s ...\n' "$BUILD_NODE"
  (cd "$PKG_DIR" && env -i \
    PATH="$(dirname "$BUILD_NODE"):/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
    HOME="${SANDBOX_HOME:-${REAL_HOME:-/tmp}}" \
    TMPDIR="$BUILD_TMP" \
    LANG="${LANG:-C.UTF-8}" \
    "$BUILD_NODE" scripts/build.mjs)
else
  printf '[install-wsl] Skipping build (--skip-build).\n'
fi

if [ "$TARGET" = "sandbox" ]; then
  (cd "$REPO_ROOT" && bash "$DSH_WSL" plugin --profile "$PROFILE" add ./packages/dsh-swarm)
else
  (cd "$REPO_ROOT" && dsh plugin --profile "$PROFILE" add ./packages/dsh-swarm)
fi

printf '\n[install-wsl] Successfully installed dsh-swarm into %s profile "%s".\n' "$TARGET" "$PROFILE"
printf '[install-wsl] Tip: Co-install TanPowasd/LLMnotBook@0.6.0 on the same profile for root-only project memory.\n'
printf '[install-wsl] Uninstall anytime with: %s\n' "$EXACT_UNINSTALL_CMD"
