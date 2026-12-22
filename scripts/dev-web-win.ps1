<#
.SYNOPSIS
  One-click isolated Web UI dev launcher for dsh-swarm (Windows PowerShell 5.1 compatible).

.DESCRIPTION
  Builds packages/dsh-swarm with the isolated Node.js runtime (env\win\node\node.exe),
  installs or refreshes it inside the isolated sandbox-home "web" profile via
  scripts\dsh-win.ps1, and launches `dsh --profile web` without ever touching
  the user's real ~/.dsh or ~/.agents directories.

.PARAMETER Port
  Listen port for the isolated Web UI (default: 3188). Pass 0 to let the OS pick a free port.

.PARAMETER HostAddress
  Bind IPv4/IPv6 literal passed to --host (default: 127.0.0.1).

.PARAMETER Profile
  Isolated sandbox profile name to install into and launch (default: web).

.PARAMETER BuildOnly
  Only build packages/dsh-swarm (skip plugin install and web server launch).

.PARAMETER SkipBuild
  Skip rebuilding packages/dsh-swarm before installing/launching.

.PARAMETER SkipInstall
  Skip running `dsh plugin --profile <Profile> add .\packages\dsh-swarm`.

.PARAMETER NoOpen
  Pass --no-open to `dsh --profile web` so no browser tab opens automatically.

.PARAMETER PassDeepSeekEnv
  Forward ambient DEEPSEEK_* environment variables into the isolated runtime
  by setting LINGSHU_PASS_DEEPSEEK_ENV=1 for the child launcher call only.

.PARAMETER IsolateCwd
  Run the isolated Web UI with cwd set to env\win\sandbox-home\workspace
  (by default cwd is the repo root so Git Tree worktrees can be tested directly).

.PARAMETER RequirePwsh7
  Fail fast if isolated portable PowerShell 7.4 LTS (env\win\pwsh\pwsh.exe) is missing,
  and pass LINGSHU_REQUIRE_PWSH7=1 into scripts\dsh-win.ps1.

.PARAMETER DryRun
  Print the exact commands that would be executed without modifying files or starting servers.
#>

[CmdletBinding()]
param(
    [ValidateRange(0, 65535)]
    [int]$Port = 3188,
    [string]$HostAddress = '127.0.0.1',
    [string]$Profile = 'web',
    [switch]$BuildOnly,
    [switch]$SkipBuild,
    [switch]$SkipInstall,
    [switch]$NoOpen,
    [switch]$PassDeepSeekEnv,
    [switch]$IsolateCwd,
    [switch]$RequirePwsh7,
    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Assert-ValidProfileName {
    param([Parameter(Mandatory = $true)][string]$Name)
    if ([string]::IsNullOrWhiteSpace($Name) -or $Name -eq '.' -or $Name -eq '..' -or $Name -eq 'node_modules' -or $Name -match '[/\\]') {
        throw "Invalid profile name '$Name'."
    }
    if ($Name.Equals('desktop', [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Profile 'desktop' is reserved for Electron Desktop and cannot be launched by dev-web-win.ps1."
    }
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$PkgDir = Join-Path $RepoRoot 'packages\dsh-swarm'
$BuildScript = Join-Path $PkgDir 'scripts\build.mjs'
$NodeExe = Join-Path $RepoRoot 'env\win\node\node.exe'
$Pwsh7Dir = Join-Path $RepoRoot 'env\win\pwsh'
$Pwsh7Exe = Join-Path $Pwsh7Dir 'pwsh.exe'
$Pwsh7Profile = Join-Path $Pwsh7Dir 'profile-utf8.ps1'
$DshWin = Join-Path $PSScriptRoot 'dsh-win.ps1'
$SandboxDshHome = Join-Path $RepoRoot 'env\win\sandbox-home\.dsh'

Assert-ValidProfileName -Name $Profile

if (-not (Test-Path -LiteralPath $BuildScript)) {
    throw "dsh-swarm build script not found at '$BuildScript'."
}
if (-not (Test-Path -LiteralPath $NodeExe)) {
    throw "Isolated Node.js runtime not found at '$NodeExe'. Bootstrap env\win first."
}
if (-not (Test-Path -LiteralPath $DshWin)) {
    throw "Isolated Windows launcher not found at '$DshWin'."
}

Write-Host '[dev-web-win] Isolated DSH_HOME:' $SandboxDshHome -ForegroundColor Cyan
Write-Host '[dev-web-win] Global ~/.dsh will NOT be read or modified.' -ForegroundColor Green

$HasPwsh7 = Test-Path -LiteralPath $Pwsh7Exe
if ($HasPwsh7) {
    Write-Host "[dev-web-win] Isolated pwsh7: $Pwsh7Exe" -ForegroundColor Green
} elseif ($RequirePwsh7 -and -not $DryRun) {
    throw "Isolated PowerShell 7.4 LTS not found at '$Pwsh7Exe'. Run .\scripts\setup-pwsh7-win.ps1 first."
} else {
    Write-Host "[dev-web-win] NOTE: Isolated pwsh7 missing at '$Pwsh7Exe' (run .\scripts\setup-pwsh7-win.ps1 to avoid PS 5.1 fallback)." -ForegroundColor Yellow
}

$DidPush = $false
$PrevPassDeepSeek = $env:LINGSHU_PASS_DEEPSEEK_ENV
$HasPrevPassDeepSeek = Test-Path Env:LINGSHU_PASS_DEEPSEEK_ENV
$PrevIsolateCwd = $env:LINGSHU_ISOLATE_CWD
$HasPrevIsolateCwd = Test-Path Env:LINGSHU_ISOLATE_CWD
$PrevRequirePwsh7 = $env:LINGSHU_REQUIRE_PWSH7
$HasPrevRequirePwsh7 = Test-Path Env:LINGSHU_REQUIRE_PWSH7
$PrevPath = $env:PATH
$HasPrevPath = Test-Path Env:PATH
$PrevPwsh7Path = $env:LINGSHU_PWSH7_PATH
$HasPrevPwsh7Path = Test-Path Env:LINGSHU_PWSH7_PATH
$PrevDshPwshPath = $env:DSH_PWSH_PATH
$HasPrevDshPwshPath = Test-Path Env:DSH_PWSH_PATH
$PrevPwsh7Profile = $env:LINGSHU_PWSH7_PROFILE
$HasPrevPwsh7Profile = Test-Path Env:LINGSHU_PWSH7_PROFILE
$ExitCode = 0

try {
    # 1. Build packages/dsh-swarm using isolated Node.js
    if (-not $SkipBuild) {
        $EsbuildDir = Join-Path $PkgDir 'node_modules\esbuild'
        if (-not $DryRun -and -not (Test-Path -LiteralPath $EsbuildDir)) {
            throw "Missing devDependencies in '$PkgDir\node_modules'. Run npm install inside packages\dsh-swarm first."
        }
        Write-Host "[dev-web-win] Step 1/3: Building packages/dsh-swarm via $NodeExe" -ForegroundColor Yellow
        if ($DryRun) {
            Write-Host "  [DryRun] (cd '$PkgDir') & '$NodeExe' scripts/build.mjs"
        } else {
            Push-Location -LiteralPath $PkgDir
            $DidPush = $true
            & $NodeExe 'scripts/build.mjs'
            if ($LASTEXITCODE -ne 0) {
                throw "Build failed with exit code $LASTEXITCODE."
            }
            Pop-Location
            $DidPush = $false
        }
    } else {
        Write-Host '[dev-web-win] Step 1/3: Skipping build (-SkipBuild).' -ForegroundColor DarkGray
    }

    if ($BuildOnly) {
        Write-Host '[dev-web-win] Build completed (-BuildOnly). Exiting without install/launch.' -ForegroundColor Green
        exit 0
    }

    # 2. Install/update dsh-swarm in isolated sandbox profile
    if (-not $SkipInstall) {
        Write-Host "[dev-web-win] Step 2/3: Installing/updating dsh-swarm in isolated profile '$Profile'" -ForegroundColor Yellow
        if ($DryRun) {
            Write-Host "  [DryRun] (cd '$RepoRoot') & '$DshWin' plugin --profile $Profile add .\packages\dsh-swarm"
        } else {
            Push-Location -LiteralPath $RepoRoot
            $DidPush = $true
            & $DshWin plugin --profile $Profile add '.\packages\dsh-swarm'
            if ($LASTEXITCODE -ne 0) {
                throw "Plugin install into isolated profile '$Profile' failed with exit code $LASTEXITCODE."
            }
            Pop-Location
            $DidPush = $false
        }
    } else {
        Write-Host '[dev-web-win] Step 2/3: Skipping plugin install (-SkipInstall).' -ForegroundColor DarkGray
    }

    # 3. Launch isolated dsh web UI
    $WebArgs = @('--profile', $Profile, '--host', $HostAddress, '--port', [string]$Port)
    if ($NoOpen) {
        $WebArgs += '--no-open'
    }

    Write-Host "[dev-web-win] Step 3/3: Launching isolated dsh web UI on http://${HostAddress}:${Port}" -ForegroundColor Yellow
    if ($PassDeepSeekEnv) {
        Write-Host '  [dev-web-win] LINGSHU_PASS_DEEPSEEK_ENV=1 (forwarding DEEPSEEK_* into sandbox)' -ForegroundColor Cyan
    } else {
        Write-Host '  [dev-web-win] DEEPSEEK_* scrubbed (pass -PassDeepSeekEnv to forward ambient keys)' -ForegroundColor DarkGray
    }

    if ($DryRun) {
        $EnvPrefix = @()
        if ($PassDeepSeekEnv) { $EnvPrefix += 'LINGSHU_PASS_DEEPSEEK_ENV=1' }
        if ($IsolateCwd) { $EnvPrefix += 'LINGSHU_ISOLATE_CWD=1' }
        if ($RequirePwsh7) {
            $EnvPrefix += 'LINGSHU_REQUIRE_PWSH7=1'
            if (-not $HasPwsh7) {
                Write-Host '  [DryRun] NOTE: -RequirePwsh7 would fail until .\scripts\setup-pwsh7-win.ps1 is run.' -ForegroundColor Yellow
            }
        }
        if ($HasPwsh7) {
            $EnvPrefix += "LINGSHU_PWSH7_PATH='$Pwsh7Exe'"
            $EnvPrefix += "DSH_PWSH_PATH='$Pwsh7Exe'"
            $EnvPrefix += "PATH='$Pwsh7Dir;...'"
        }
        $PrefixText = if ($EnvPrefix.Count -gt 0) { ($EnvPrefix -join ' ') + ' ' } else { '' }
        Write-Host "  [DryRun] (cd '$RepoRoot') ${PrefixText}& '$DshWin' $($WebArgs -join ' ')"
        exit 0
    }

    if ($PassDeepSeekEnv) {
        $env:LINGSHU_PASS_DEEPSEEK_ENV = '1'
    } else {
        Remove-Item Env:LINGSHU_PASS_DEEPSEEK_ENV -ErrorAction SilentlyContinue
    }
    if ($IsolateCwd) {
        $env:LINGSHU_ISOLATE_CWD = '1'
    } else {
        Remove-Item Env:LINGSHU_ISOLATE_CWD -ErrorAction SilentlyContinue
    }
    if ($RequirePwsh7) {
        $env:LINGSHU_REQUIRE_PWSH7 = '1'
    } else {
        Remove-Item Env:LINGSHU_REQUIRE_PWSH7 -ErrorAction SilentlyContinue
    }
    if ($HasPwsh7) {
        $env:PATH = "$Pwsh7Dir;$PrevPath"
        $env:LINGSHU_PWSH7_PATH = $Pwsh7Exe
        $env:DSH_PWSH_PATH = $Pwsh7Exe
        if (Test-Path -LiteralPath $Pwsh7Profile) {
            $env:LINGSHU_PWSH7_PROFILE = $Pwsh7Profile
        }
    }

    Push-Location -LiteralPath $RepoRoot
    $DidPush = $true
    & $DshWin @WebArgs
    $ExitCode = $LASTEXITCODE
}
finally {
    if ($DidPush) {
        Pop-Location
    }
    if ($HasPrevPassDeepSeek) {
        $env:LINGSHU_PASS_DEEPSEEK_ENV = $PrevPassDeepSeek
    } else {
        Remove-Item Env:LINGSHU_PASS_DEEPSEEK_ENV -ErrorAction SilentlyContinue
    }
    if ($HasPrevIsolateCwd) {
        $env:LINGSHU_ISOLATE_CWD = $PrevIsolateCwd
    } else {
        Remove-Item Env:LINGSHU_ISOLATE_CWD -ErrorAction SilentlyContinue
    }
    if ($HasPrevRequirePwsh7) {
        $env:LINGSHU_REQUIRE_PWSH7 = $PrevRequirePwsh7
    } else {
        Remove-Item Env:LINGSHU_REQUIRE_PWSH7 -ErrorAction SilentlyContinue
    }
    if ($HasPrevPath) {
        $env:PATH = $PrevPath
    } else {
        Remove-Item Env:PATH -ErrorAction SilentlyContinue
    }
    if ($HasPrevPwsh7Path) {
        $env:LINGSHU_PWSH7_PATH = $PrevPwsh7Path
    } else {
        Remove-Item Env:LINGSHU_PWSH7_PATH -ErrorAction SilentlyContinue
    }
    if ($HasPrevDshPwshPath) {
        $env:DSH_PWSH_PATH = $PrevDshPwshPath
    } else {
        Remove-Item Env:DSH_PWSH_PATH -ErrorAction SilentlyContinue
    }
    if ($HasPrevPwsh7Profile) {
        $env:LINGSHU_PWSH7_PROFILE = $PrevPwsh7Profile
    } else {
        Remove-Item Env:LINGSHU_PWSH7_PROFILE -ErrorAction SilentlyContinue
    }
}

exit $ExitCode
