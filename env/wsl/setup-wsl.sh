#!/usr/bin/env bash
# Reproducible, 100% isolated bootstrap for @deepseek-ai/dsh@0.3.0-rc.4 inside WSL (Ubuntu-24.04).
# Installs isolated Node.js v24.24.0 LTS, isolated pnpm, and @deepseek-ai/dsh into
# WSL-native ext4 storage ($HOME/.lingshu-swarm-clean/) without touching system packages,
# user ~/.dsh, user ~/.agents, or Windows C:\Users\<user>\.dsh.
#
# Usage:
#   bash setup-wsl.sh [--reset-sandbox] [--force-reinstall] [--skip-verify]
#
# Environment overrides:
#   LINGSHU_WSL_CLEAN_ROOT  Override clean runtime root (default: <real HOME>/.lingshu-swarm-clean)
#   LINGSHU_NODE_VERSION    Override Node version (default: 24.24.0; must satisfy ^24.22.3 || >=26.13.1)
#   LINGSHU_PNPM_VERSION    Override isolated pnpm version (default: 12.30.1)

set -euo pipefail

NODE_VERSION="${LINGSHU_NODE_VERSION:-24.24.0}"
PNPM_VERSION="${LINGSHU_PNPM_VERSION:-12.30.1}"

# Official SHA-256 checksums from https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
NODE_SHA256_X64="e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17"
NODE_SHA256_ARM64="1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31"

RESET_SANDBOX=0
FORCE_REINSTALL=0
SKIP_VERIFY=0

for arg in "$@"; do
  case "$arg" in
    --reset-sandbox)
      RESET_SANDBOX=1
      ;;
    --force-reinstall)
      FORCE_REINSTALL=1
      ;;
    --skip-verify)
      SKIP_VERIFY=1
      ;;
    -h|--help)
      sed -n '1,14p' "$0"
      exit 0
      ;;
    *)
      printf 'ERROR: Unknown option: %s\n' "$arg" >&2
      exit 2
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
MANIFEST_PATH="$SCRIPT_DIR/package.json"
LOCK_PATH="$SCRIPT_DIR/package-lock.json"
LAUNCHER_SH="$REPO_ROOT/scripts/dsh-wsl.sh"

if [ ! -f "$MANIFEST_PATH" ]; then
  printf 'ERROR: Missing runtime manifest: %s\n' "$MANIFEST_PATH" >&2
  exit 1
fi

# Resolve real Linux home from NSS first (prevents nested/re-entrant runs where HOME is already sandbox-home).
REAL_HOME="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || true)"
if [ -z "$REAL_HOME" ]; then
  REAL_HOME="${HOME:-}"
fi
if [ -z "$REAL_HOME" ]; then
  printf 'ERROR: Unable to determine real Linux HOME.\n' >&2
  exit 1
fi

CLEAN_ROOT="${LINGSHU_WSL_CLEAN_ROOT:-$REAL_HOME/.lingshu-swarm-clean}"
case "$CLEAN_ROOT" in
  "$REAL_HOME"|"$REAL_HOME/"|"$REAL_HOME/.dsh"|"$REAL_HOME/.dsh/"|"$REAL_HOME/.dsh/"*|"$REAL_HOME/.agents"|"$REAL_HOME/.agents/"|"$REAL_HOME/.agents/"*|"/")
    printf 'ERROR: Refusing unsafe LINGSHU_WSL_CLEAN_ROOT=%s\n' "$CLEAN_ROOT" >&2
    exit 1
    ;;
esac

# Warn if user somehow pointed CLEAN_ROOT at /mnt/<drive> (poor symlink/native perf).
case "$CLEAN_ROOT" in
  /mnt/[a-zA-Z]/*|/mnt/[a-zA-Z])
    printf 'ERROR: LINGSHU_WSL_CLEAN_ROOT must be on WSL-native Linux filesystem (not %s).\n' "$CLEAN_ROOT" >&2
    exit 1
    ;;
esac

NODE_DIR="$CLEAN_ROOT/node"
TOOLS_DIR="$CLEAN_ROOT/tools"
RUNTIME_DIR="$CLEAN_ROOT/runtime"
SANDBOX_HOME="$CLEAN_ROOT/sandbox-home"
DOWNLOAD_DIR="$CLEAN_ROOT/.downloads"

# Check required host CLI tools.
for cmd in curl tar xz sha256sum; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    printf 'ERROR: Required tool "%s" not found in PATH. Install it (e.g. sudo apt-get install -y curl xz-utils coreutils) and re-run.\n' "$cmd" >&2
    exit 1
  fi
done

ensure_sandbox_dirs() {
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
  chmod 700 "$SANDBOX_HOME/.ssh" "$SANDBOX_HOME/tmp"
  if [ ! -f "$SANDBOX_HOME/.npmrc" ]; then
    : > "$SANDBOX_HOME/.npmrc"
  fi
}

mkdir -p "$CLEAN_ROOT" "$DOWNLOAD_DIR"

if [ "$RESET_SANDBOX" -eq 1 ]; then
  printf '[setup-wsl] Resetting sandbox home: %s\n' "$SANDBOX_HOME"
  rm -rf "$SANDBOX_HOME"
fi
ensure_sandbox_dirs

# Ensure executable bit on the WSL launcher (if on a filesystem supporting chmod).
if [ -f "$LAUNCHER_SH" ]; then
  chmod +x "$LAUNCHER_SH" 2>/dev/null || true
fi

# Determine architecture for official Node tarball.
UNAME_M="$(uname -m)"
case "$UNAME_M" in
  x86_64|amd64)
    NODE_ARCH="x64"
    NODE_EXPECTED_SHA256="$NODE_SHA256_X64"
    ;;
  aarch64|arm64)
    NODE_ARCH="arm64"
    NODE_EXPECTED_SHA256="$NODE_SHA256_ARM64"
    ;;
  *)
    printf 'ERROR: Unsupported Linux CPU architecture: %s\n' "$UNAME_M" >&2
    exit 1
    ;;
esac

# Step 1: Install isolated Node.js runtime into $NODE_DIR.
CURRENT_NODE_VER=""
if [ -x "$NODE_DIR/bin/node" ]; then
  CURRENT_NODE_VER="$("$NODE_DIR/bin/node" -v 2>/dev/null || true)"
fi

if [ "$FORCE_REINSTALL" -eq 1 ] || [ "$CURRENT_NODE_VER" != "v${NODE_VERSION}" ]; then
  TARBALL="node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
  URL="https://nodejs.org/dist/v${NODE_VERSION}/${TARBALL}"
  TMP_TAR="$DOWNLOAD_DIR/$TARBALL"
  TMP_EXTRACT="$DOWNLOAD_DIR/extract-node-$$"

  printf '[setup-wsl] Downloading Node.js v%s (%s)...\n' "$NODE_VERSION" "$NODE_ARCH"
  curl -fsSL --retry 3 --retry-delay 2 -o "$TMP_TAR" "$URL"

  if [ "$NODE_VERSION" = "24.24.0" ]; then
    ACTUAL_SHA256="$(sha256sum "$TMP_TAR" | awk '{print $1}')"
    if [ "$ACTUAL_SHA256" != "$NODE_EXPECTED_SHA256" ]; then
      printf 'ERROR: SHA-256 mismatch for %s\n  expected: %s\n  actual:   %s\n' \
        "$TARBALL" "$NODE_EXPECTED_SHA256" "$ACTUAL_SHA256" >&2
      rm -f "$TMP_TAR"
      exit 1
    fi
    printf '[setup-wsl] Verified SHA-256: %s\n' "$ACTUAL_SHA256"
  else
    printf '[setup-wsl] Verifying SHA-256 against official SHASUMS256.txt...\n'
    SHASUMS_URL="https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt"
    EXPECTED_DYNAMIC="$(curl -fsSL "$SHASUMS_URL" | awk -v f="$TARBALL" '$2 == f {print $1; exit}')"
    if [ -z "$EXPECTED_DYNAMIC" ]; then
      printf 'ERROR: Could not find %s in %s\n' "$TARBALL" "$SHASUMS_URL" >&2
      rm -f "$TMP_TAR"
      exit 1
    fi
    ACTUAL_SHA256="$(sha256sum "$TMP_TAR" | awk '{print $1}')"
    if [ "$ACTUAL_SHA256" != "$EXPECTED_DYNAMIC" ]; then
      printf 'ERROR: SHA-256 mismatch for %s\n  expected: %s\n  actual:   %s\n' \
        "$TARBALL" "$EXPECTED_DYNAMIC" "$ACTUAL_SHA256" >&2
      rm -f "$TMP_TAR"
      exit 1
    fi
    printf '[setup-wsl] Verified SHA-256: %s\n' "$ACTUAL_SHA256"
  fi

  rm -rf "$TMP_EXTRACT"
  mkdir -p "$TMP_EXTRACT"
  tar -xJf "$TMP_TAR" -C "$TMP_EXTRACT" --strip-components=1

  rm -rf "$NODE_DIR"
  mv "$TMP_EXTRACT" "$NODE_DIR"
  rm -f "$TMP_TAR"
else
  printf '[setup-wsl] Isolated Node.js already matches %s at %s\n' "$CURRENT_NODE_VER" "$NODE_DIR"
fi

# Build clean Linux-only PATH + isolated npm/pnpm environment for install steps.
ISOLATED_PATH="$NODE_DIR/bin:$TOOLS_DIR/node_modules/.bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
run_isolated_npm() {
  env -i \
    PATH="$ISOLATED_PATH" \
    HOME="$SANDBOX_HOME" \
    XDG_CONFIG_HOME="$SANDBOX_HOME/.config" \
    XDG_DATA_HOME="$SANDBOX_HOME/.local/share" \
    XDG_CACHE_HOME="$SANDBOX_HOME/.cache" \
    XDG_STATE_HOME="$SANDBOX_HOME/.local/state" \
    TMPDIR="$SANDBOX_HOME/tmp" \
    LANG="${LANG:-C.UTF-8}" \
    PNPM_HOME="$SANDBOX_HOME/.local/share/pnpm" \
    npm_config_cache="$SANDBOX_HOME/.npm-cache" \
    npm_config_userconfig="$SANDBOX_HOME/.npmrc" \
    npm_config_globalconfig="/dev/null" \
    npm_config_prefix="$SANDBOX_HOME/.npm-global" \
    npm_config_audit="false" \
    npm_config_fund="false" \
    npm_config_update_notifier="false" \
    "$NODE_DIR/bin/npm" "$@"
}

# Step 2: Install isolated pnpm (needed for `dsh plugin --profile <name> ...`).
CURRENT_PNPM_VER=""
if [ -x "$TOOLS_DIR/node_modules/.bin/pnpm" ]; then
  CURRENT_PNPM_VER="$(env -i PATH="$ISOLATED_PATH" HOME="$SANDBOX_HOME" "$TOOLS_DIR/node_modules/.bin/pnpm" --version 2>/dev/null || true)"
fi

if [ "$FORCE_REINSTALL" -eq 1 ] || [ "$CURRENT_PNPM_VER" != "$PNPM_VERSION" ]; then
  printf '[setup-wsl] Installing isolated pnpm@%s into %s...\n' "$PNPM_VERSION" "$TOOLS_DIR"
  mkdir -p "$TOOLS_DIR"
  cat > "$TOOLS_DIR/package.json" <<EOF
{
  "name": "lingshu-swarm-wsl-tools",
  "private": true,
  "dependencies": {
    "pnpm": "${PNPM_VERSION}"
  }
}
EOF
  run_isolated_npm --prefix "$TOOLS_DIR" install --no-package-lock
else
  printf '[setup-wsl] Isolated pnpm already matches %s at %s\n' "$CURRENT_PNPM_VER" "$TOOLS_DIR"
fi

# Step 3: Install @deepseek-ai/dsh from env/wsl/package.json into WSL-native $RUNTIME_DIR.
mkdir -p "$RUNTIME_DIR"
MANIFEST_CHANGED=0
if [ ! -f "$RUNTIME_DIR/package.json" ] || ! cmp -s "$MANIFEST_PATH" "$RUNTIME_DIR/package.json"; then
  cp "$MANIFEST_PATH" "$RUNTIME_DIR/package.json"
  MANIFEST_CHANGED=1
fi

HAS_LOCK=0
if [ -f "$LOCK_PATH" ]; then
  HAS_LOCK=1
  if [ ! -f "$RUNTIME_DIR/package-lock.json" ] || ! cmp -s "$LOCK_PATH" "$RUNTIME_DIR/package-lock.json"; then
    cp "$LOCK_PATH" "$RUNTIME_DIR/package-lock.json"
    MANIFEST_CHANGED=1
  fi
fi

if [ "$FORCE_REINSTALL" -eq 1 ] || [ "$MANIFEST_CHANGED" -eq 1 ] || [ ! -f "$RUNTIME_DIR/node_modules/@deepseek-ai/dsh/lib/bin.js" ]; then
  if [ "$HAS_LOCK" -eq 1 ]; then
    printf '[setup-wsl] Running isolated npm ci in %s...\n' "$RUNTIME_DIR"
    run_isolated_npm --prefix "$RUNTIME_DIR" ci
  else
    printf '[setup-wsl] Running isolated npm install in %s...\n' "$RUNTIME_DIR"
    run_isolated_npm --prefix "$RUNTIME_DIR" install
  fi
else
  printf '[setup-wsl] Runtime already installed at %s (use --force-reinstall to rebuild)\n' "$RUNTIME_DIR"
fi

# Clean empty download dir after successful setup.
rm -rf "$DOWNLOAD_DIR"

# Step 4: Verify clean runtime via scripts/dsh-wsl.sh.
if [ "$SKIP_VERIFY" -eq 0 ] && [ -f "$LAUNCHER_SH" ]; then
  printf '\n[setup-wsl] Verification:\n'
  printf '  node:    %s\n' "$("$NODE_DIR/bin/node" -v)"
  printf '  pnpm:    %s\n' "$(env -i PATH="$ISOLATED_PATH" HOME="$SANDBOX_HOME" "$TOOLS_DIR/node_modules/.bin/pnpm" --version)"
  printf '  dsh:     %s\n' "$(LINGSHU_WSL_CLEAN_ROOT="$CLEAN_ROOT" bash "$LAUNCHER_SH" --version)"
  printf '  root:    %s\n' "$CLEAN_ROOT"
  printf '  sandbox: %s\n' "$SANDBOX_HOME"
  printf '  Checking headless --dump-config (zero-network init)...\n'
  (cd "$SANDBOX_HOME/workspace" && LINGSHU_WSL_CLEAN_ROOT="$CLEAN_ROOT" bash "$LAUNCHER_SH" headless --dump-config >/dev/null)
  printf '  OK: headless --dump-config succeeded inside sandbox.\n'
fi

printf '\n[setup-wsl] Done. Launch with:\n  %s --version\n' "$LAUNCHER_SH"
