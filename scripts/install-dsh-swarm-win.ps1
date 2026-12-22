<#
.SYNOPSIS
  Opt-in Windows installer for dsh-swarm (Windows PowerShell 5.1 compatible).

.DESCRIPTION
  Builds packages/dsh-swarm and installs it into either:
    - sandbox (default): the isolated env\win\sandbox-home runtime via scripts\dsh-win.ps1
    - global (opt-in):   the user's real dsh profile on PATH (NEVER touched unless -Target global is passed)

.PARAMETER Target
  Install destination: 'sandbox' (default, zero global side effects) or 'global' (explicit opt-in).

.PARAMETER Profile
  Target dsh profile name (default: 'web').

.PARAMETER SkipBuild
  Skip rebuilding packages/dsh-swarm before installing.

.PARAMETER Yes
  Skip the interactive confirmation prompt when -Target global is passed.

.PARAMETER RequirePwsh7
  In sandbox mode, fail fast if isolated portable PowerShell 7.4 LTS (env\win\pwsh\pwsh.exe)
  is missing, and pass LINGSHU_REQUIRE_PWSH7=1 into scripts\dsh-win.ps1.

.PARAMETER DryRun
  Print the exact commands and target paths without building or modifying any profile.
#>

[CmdletBinding()]
param(
    [ValidateSet('sandbox', 'global')]
    [string]$Target = 'sandbox',
    [string]$Profile = 'web',
    [switch]$SkipBuild,
    [switch]$Yes,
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
}

function ConvertTo-Ps5NativeArg {
    param([AllowNull()][string]$Value)
    if ($null -eq $Value -or $Value.Length -eq 0) {
        return '""'
    }
    $Escaped = $Value -replace '(\\*)"', '$1$1\"'
    if ($Escaped -match '\s') {
        return '"' + ($Escaped -replace '(\\*)$', '$1$1') + '"'
    }
    return $Escaped
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$PkgDir = Join-Path $RepoRoot 'packages\dsh-swarm'
$BuildScript = Join-Path $PkgDir 'scripts\build.mjs'
$IsolatedNode = Join-Path $RepoRoot 'env\win\node\node.exe'
$Pwsh7Dir = Join-Path $RepoRoot 'env\win\pwsh'
$Pwsh7Exe = Join-Path $Pwsh7Dir 'pwsh.exe'
$Pwsh7Profile = Join-Path $Pwsh7Dir 'profile-utf8.ps1'
$DshWin = Join-Path $PSScriptRoot 'dsh-win.ps1'
$SandboxDshHome = Join-Path $RepoRoot 'env\win\sandbox-home\.dsh'
$HasPwsh7 = Test-Path -LiteralPath $Pwsh7Exe

Assert-ValidProfileName -Name $Profile

if (-not (Test-Path -LiteralPath $BuildScript)) {
    throw "dsh-swarm build script not found at '$BuildScript'."
}

# Resolve Node binary for building (always prefer isolated env\win\node\node.exe)
$BuildNode = $null
if (Test-Path -LiteralPath $IsolatedNode) {
    $BuildNode = $IsolatedNode
} elseif ($Target -eq 'global') {
    $NodeCmd = Get-Command 'node' -ErrorAction SilentlyContinue
    if ($null -ne $NodeCmd) {
        $BuildNode = $NodeCmd.Source
    }
}

if ($Target -eq 'sandbox') {
    Write-Host '[install-win] Target: SANDBOX (isolated, safe default)' -ForegroundColor Green
    Write-Host "[install-win] DSH_HOME: $SandboxDshHome"
    Write-Host "[install-win] Profile:  $Profile"
    Write-Host '[install-win] Global ~/.dsh will NOT be touched.' -ForegroundColor Green
    if ($HasPwsh7) {
        Write-Host "[install-win] pwsh7:    $Pwsh7Exe" -ForegroundColor Green
    } else {
        Write-Host "[install-win] pwsh7:    MISSING (run .\scripts\setup-pwsh7-win.ps1 to avoid PS 5.1 fallback)" -ForegroundColor Yellow
    }
    $ExactInstallCmd = ".\scripts\dsh-win.ps1 plugin --profile $Profile add .\packages\dsh-swarm"
    $ExactUninstallCmd = ".\scripts\dsh-win.ps1 plugin --profile $Profile remove dsh-swarm"
} else {
    $GlobalDshHome = if (-not [string]::IsNullOrWhiteSpace($env:DSH_HOME)) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
    Write-Host '[install-win] Target: GLOBAL (explicit opt-in -- modifies real dsh profile)' -ForegroundColor Yellow
    Write-Host "[install-win] DSH_HOME: $GlobalDshHome"
    Write-Host "[install-win] Profile:  $Profile"
    Write-Host "[install-win] Target dir: $(Join-Path $GlobalDshHome "profiles\$Profile")"
    if ($Profile.Equals('desktop', [System.StringComparison]::OrdinalIgnoreCase)) {
        Write-Host "[install-win] WARNING: Ensure DeepSeek Harness Desktop is fully quit before modifying the 'desktop' profile." -ForegroundColor Yellow
    }
    $ExactInstallCmd = "dsh plugin --profile $Profile add .\packages\dsh-swarm"
    $ExactUninstallCmd = "dsh plugin --profile $Profile remove dsh-swarm"
}

Write-Host "[install-win] Install command:   $ExactInstallCmd" -ForegroundColor Cyan
Write-Host "[install-win] Uninstall command: $ExactUninstallCmd" -ForegroundColor DarkGray

if ($DryRun) {
    Write-Host '[install-win] --- DRY RUN (no build, no writes) ---' -ForegroundColor Magenta
    if (-not $SkipBuild) {
        $NodeLabel = if ($BuildNode) { $BuildNode } else { '<missing node.exe>' }
        Write-Host "  [DryRun] (cd '$PkgDir') & '$NodeLabel' scripts/build.mjs"
    }
    Write-Host "  [DryRun] (cd '$RepoRoot') $ExactInstallCmd"
    if ($Target -eq 'global') {
        $DshCmd = Get-Command 'dsh' -ErrorAction SilentlyContinue
        if ($null -ne $DshCmd) {
            Write-Host "  [DryRun] Detected global dsh CLI: $($DshCmd.Source)" -ForegroundColor Green
        } else {
            Write-Host '  [DryRun] NOTE: Global `dsh` CLI not currently found on PATH.' -ForegroundColor Yellow
        }
    } else {
        $LauncherState = if (Test-Path -LiteralPath $DshWin) { 'found' } else { 'MISSING' }
        $PwshState = if ($HasPwsh7) { "found ($Pwsh7Exe)" } else { 'MISSING' }
        Write-Host "  [DryRun] Isolated launcher scripts\dsh-win.ps1: $LauncherState"
        Write-Host "  [DryRun] Isolated PowerShell 7.4 LTS: $PwshState"
        if ($HasPwsh7) {
            Write-Host "  [DryRun] Exports: LINGSHU_PWSH7_PATH='$Pwsh7Exe' DSH_PWSH_PATH='$Pwsh7Exe' PATH='$Pwsh7Dir;...'"
        }
        if ($RequirePwsh7 -and -not $HasPwsh7) {
            Write-Host '  [DryRun] NOTE: -RequirePwsh7 would fail until .\scripts\setup-pwsh7-win.ps1 is run.' -ForegroundColor Yellow
        }
    }
    exit 0
}

# Preflight checks (only executed when not -DryRun)
if ($Target -eq 'sandbox' -and -not (Test-Path -LiteralPath $DshWin)) {
    throw "Isolated launcher not found at '$DshWin'."
}
if ($Target -eq 'sandbox' -and $RequirePwsh7 -and -not $HasPwsh7) {
    throw "Isolated PowerShell 7.4 LTS not found at '$Pwsh7Exe'. Run .\scripts\setup-pwsh7-win.ps1 first."
}
if ($Target -eq 'global') {
    $GlobalDshCmd = Get-Command 'dsh' -ErrorAction SilentlyContinue
    if ($null -eq $GlobalDshCmd) {
        throw "Global 'dsh' command not found on PATH. Install @deepseek-ai/dsh or use -Target sandbox."
    }
    if (-not $Yes) {
        Write-Host ''
        $Confirmation = Read-Host "Type 'yes' to install dsh-swarm into your REAL dsh profile '$Profile'"
        if ($Confirmation -ne 'yes') {
            Write-Host '[install-win] Aborted by user. No changes were made.' -ForegroundColor Yellow
            exit 0
        }
    }
}

$DidPush = $false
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
try {
    if ($Target -eq 'sandbox') {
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
    }
    if (-not $SkipBuild) {
        if (-not $BuildNode) {
            throw "No usable Node.js runtime found to build packages/dsh-swarm (expected '$IsolatedNode')."
        }
        $EsbuildDir = Join-Path $PkgDir 'node_modules\esbuild'
        if (-not (Test-Path -LiteralPath $EsbuildDir)) {
            throw "Missing devDependencies in '$PkgDir\node_modules'. Run npm install inside packages\dsh-swarm first."
        }
        Write-Host "[install-win] Building packages/dsh-swarm with $BuildNode ..." -ForegroundColor Yellow
        Push-Location -LiteralPath $PkgDir
        $DidPush = $true
        & $BuildNode 'scripts/build.mjs'
        if ($LASTEXITCODE -ne 0) {
            throw "Build failed with exit code $LASTEXITCODE."
        }
        Pop-Location
        $DidPush = $false
    } else {
        Write-Host '[install-win] Skipping build (-SkipBuild).' -ForegroundColor DarkGray
    }

    Push-Location -LiteralPath $RepoRoot
    $DidPush = $true

    if ($Target -eq 'sandbox') {
        & $DshWin plugin --profile $Profile add '.\packages\dsh-swarm'
        $Code = $LASTEXITCODE
    } else {
        $InvokeArgs = @('plugin', '--profile', $Profile, 'add', '.\packages\dsh-swarm')
        if ($PSVersionTable.PSVersion.Major -lt 7) {
            $InvokeArgs = @($InvokeArgs | ForEach-Object { ConvertTo-Ps5NativeArg -Value $_ })
        }
        & dsh @InvokeArgs
        $Code = $LASTEXITCODE
    }

    if ($Code -ne 0) {
        throw "Plugin install failed with exit code $Code."
    }

    Write-Host ''
    Write-Host "[install-win] Successfully installed dsh-swarm into $Target profile '$Profile'." -ForegroundColor Green
    Write-Host "[install-win] Tip: Co-install TanPowasd/LLMnotBook@0.6.0 on the same profile for root-only project memory." -ForegroundColor Cyan
    Write-Host "[install-win] Uninstall anytime with: $ExactUninstallCmd" -ForegroundColor DarkGray
}
finally {
    if ($DidPush) {
        Pop-Location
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

exit 0
