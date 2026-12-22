<#
.SYNOPSIS
  Windows PowerShell 5.1 bridge to the isolated @deepseek-ai/dsh runtime in WSL (Ubuntu-24.04).

.DESCRIPTION
  Runs preflight checks for WSL2 availability (cleanly diagnosing disabled VirtualMachinePlatform /
  Microsoft-Windows-Subsystem-Linux / HCS_E_SERVICE_NOT_AVAILABLE), clears WSLENV and all inherited
  Windows environment variables before crossing into WSL via `env -i`, and invokes `scripts/dsh-wsl.sh`
  (or `env/wsl/setup-wsl.sh` with `-Setup`).

  Because this script reads `$args` directly instead of declaring overlapping named parameters,
  every dsh flag (`-h`, `--help`, `--version`, `headless --dump-config`, etc.) forwards verbatim.

.NOTES
  Bridge-only env vars:
    $env:LINGSHU_WSL_DISTRO             Override WSL distro name (default: Ubuntu-24.04)
    $env:LINGSHU_WSL_CLEAN_ROOT         Override WSL clean runtime root inside Linux
    $env:LINGSHU_PASS_DEEPSEEK_ENV      Set to "1" to forward all DEEPSEEK_* vars into sandbox
    $env:LINGSHU_PASS_DEEPSEEK_API_KEY  Backward-compatible alias to forward DEEPSEEK_API_KEY only
    $env:LINGSHU_ISOLATE_CWD            Set to "1" to chdir into <sandbox-home>/workspace

  Bridge-only leading mode flags (consumed only as first arg):
    -Setup         Run env/wsl/setup-wsl.sh (remaining args passed to setup-wsl.sh)
    -CheckOnly     Run WSL2 preflight diagnostics only and exit 0 if ready, 2 if blocked
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Distro = if ($env:LINGSHU_WSL_DISTRO) { $env:LINGSHU_WSL_DISTRO } else { "Ubuntu-24.04" }
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$LauncherWin = Join-Path $PSScriptRoot "dsh-wsl.sh"
$SetupWin = Join-Path $RepoRoot "env\wsl\setup-wsl.sh"

$Mode = "run"
$ForwardArgs = @()
if ($args.Count -gt 0) {
    if ($args[0] -eq "-Setup") {
        $Mode = "setup"
        if ($args.Count -gt 1) { $ForwardArgs = @($args[1..($args.Count - 1)]) }
    } elseif ($args[0] -eq "-CheckOnly") {
        $Mode = "check"
    } else {
        $ForwardArgs = @($args)
    }
}

function Convert-ToWslPath {
    param([Parameter(Mandatory = $true)][string]$WindowsPath)
    $full = [System.IO.Path]::GetFullPath($WindowsPath)
    if ($full -match "^([A-Za-z]):\\(.*)$") {
        $drive = $Matches[1].ToLowerInvariant()
        $rest = $Matches[2] -replace "\\", "/"
        return "/mnt/$drive/$rest"
    }
    throw "Unsupported Windows path format for WSL mount conversion: $full"
}

function Decode-WslText {
    param([byte[]]$Bytes)
    if (-not $Bytes -or $Bytes.Length -eq 0) { return "" }
    # wsl.exe outputs UTF-16LE for control/error messages and UTF-8 for Linux stdout.
    $nullCount = 0
    for ($i = 1; $i -lt $Bytes.Length; $i += 2) {
        if ($Bytes[$i] -eq 0) { $nullCount++ }
    }
    if ($Bytes.Length -ge 2 -and ($nullCount -gt ($Bytes.Length / 6))) {
        return [System.Text.Encoding]::Unicode.GetString($Bytes).TrimStart([char]0xFEFF)
    }
    return [System.Text.Encoding]::UTF8.GetString($Bytes).TrimStart([char]0xFEFF)
}

function Format-NativeArg {
    param([AllowEmptyString()][string]$Arg)
    if ($null -eq $Arg -or $Arg.Length -eq 0) {
        return '""'
    }
    $escaped = $Arg -replace '(\\*)"', '$1$1\"'
    if ($escaped -match '\s') {
        $escaped = $escaped -replace '(\\+)$', '$1$1'
        return '"' + $escaped + '"'
    }
    return $escaped
}

function Invoke-WslCapture {
    param([string[]]$Arguments)
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "wsl.exe"
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $escaped = foreach ($a in $Arguments) {
        Format-NativeArg -Arg $a
    }
    $psi.Arguments = ($escaped -join " ")
    $proc = [System.Diagnostics.Process]::Start($psi)
    $outMs = New-Object System.IO.MemoryStream
    $errMs = New-Object System.IO.MemoryStream
    $proc.StandardOutput.BaseStream.CopyTo($outMs)
    $proc.StandardError.BaseStream.CopyTo($errMs)
    $proc.WaitForExit()
    return [PSCustomObject]@{
        ExitCode = $proc.ExitCode
        StdOut   = (Decode-WslText $outMs.ToArray()).Trim()
        StdErr   = (Decode-WslText $errMs.ToArray()).Trim()
    }
}

function Write-WslBlockedDiagnostic {
    param([string]$Detail)
    Write-Host "[dsh-wsl] ERROR: Cannot start WSL distro '$Distro'." -ForegroundColor Red
    if ($Detail) {
        Write-Host "[dsh-wsl] WSL detail: $Detail" -ForegroundColor Yellow
    }

    $featureInfo = @()
    try {
        $features = Get-CimInstance -ClassName Win32_OptionalFeature -Filter "Name='VirtualMachinePlatform' OR Name='Microsoft-Windows-Subsystem-Linux'" -ErrorAction Stop
        foreach ($f in $features) {
            $stateText = switch ($f.InstallState) {
                1 { "Enabled" }
                2 { "Disabled" }
                3 { "Absent" }
                default { "State=$($f.InstallState)" }
            }
            $featureInfo += "  - $($f.Name): $stateText"
        }
    } catch {
        $featureInfo += "  - (Unable to query Win32_OptionalFeature: $($_.Exception.Message))"
    }

    Write-Host "[dsh-wsl] Optional Windows feature state:" -ForegroundColor Yellow
    foreach ($line in $featureInfo) {
        Write-Host $line -ForegroundColor Yellow
    }

    $vmcomputeExists = Test-Path "C:\Windows\System32\vmcompute.exe"
    Write-Host "  - vmcompute.exe present: $vmcomputeExists" -ForegroundColor Yellow
    $rebootPending = Test-Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending"
    Write-Host "  - Reboot pending: $rebootPending" -ForegroundColor Yellow
    Write-Host ""
    if ($rebootPending) {
        Write-Host "[dsh-wsl] Fix: A Windows reboot is already pending to finish enabling WSL2 features." -ForegroundColor Cyan
        Write-Host "  1. Reboot Windows"
        Write-Host "  2. Bootstrap clean WSL runtime: .\scripts\dsh-wsl.ps1 -Setup"
    } else {
        Write-Host "[dsh-wsl] Fix (requires Administrator + reboot):" -ForegroundColor Cyan
        Write-Host "  1. Open PowerShell as Administrator"
        Write-Host "  2. Run: wsl.exe --install --no-distribution"
        Write-Host "     (or enable VirtualMachinePlatform + Microsoft-Windows-Subsystem-Linux)"
        Write-Host "  3. Reboot Windows"
        Write-Host "  4. Bootstrap clean WSL runtime: .\scripts\dsh-wsl.ps1 -Setup"
    }
}

# Preflight 1: ensure wsl.exe exists.
if (-not (Get-Command "wsl.exe" -ErrorAction SilentlyContinue)) {
    Write-Host "[dsh-wsl] ERROR: wsl.exe was not found on PATH." -ForegroundColor Red
    exit 2
}

# Preflight 2: check distro registration and WSL2 startup capability.
$listRes = Invoke-WslCapture -Arguments @("-l", "-q")
$distros = @($listRes.StdOut -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($distros -notcontains $Distro) {
    Write-Host "[dsh-wsl] ERROR: WSL distro '$Distro' is not registered. Found: $($distros -join ', ')" -ForegroundColor Red
    exit 2
}

$probeRes = Invoke-WslCapture -Arguments @("-d", $Distro, "--exec", "/bin/true")
if ($probeRes.ExitCode -ne 0) {
    $combined = ($probeRes.StdErr, $probeRes.StdOut | Where-Object { $_ }) -join " | "
    Write-WslBlockedDiagnostic -Detail $combined
    exit 2
}

if ($Mode -eq "check") {
    Write-Host "[dsh-wsl] OK: WSL distro '$Distro' is running and ready." -ForegroundColor Green
    exit 0
}

# Verify target script exists on Windows side.
$TargetWin = if ($Mode -eq "setup") { $SetupWin } else { $LauncherWin }
if (-not (Test-Path $TargetWin)) {
    Write-Host "[dsh-wsl] ERROR: Missing script: $TargetWin" -ForegroundColor Red
    exit 1
}
$TargetWsl = Convert-ToWslPath -WindowsPath $TargetWin

# Build clean `env -i` invocation so zero Windows env vars (including WSLENV, USERPROFILE, DSH_*) cross into WSL.
$EnvPairs = @(
    "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    "LANG=C.UTF-8"
)
if ($env:TERM) {
    $EnvPairs += "TERM=$($env:TERM)"
} else {
    $EnvPairs += "TERM=xterm-256color"
}
if ($env:LINGSHU_WSL_CLEAN_ROOT) {
    $EnvPairs += "LINGSHU_WSL_CLEAN_ROOT=$($env:LINGSHU_WSL_CLEAN_ROOT)"
}
if ($Mode -eq "run") {
    if ($env:LINGSHU_ISOLATE_CWD -eq "1") {
        $EnvPairs += "LINGSHU_ISOLATE_CWD=1"
    }
    if ($env:LINGSHU_PASS_DEEPSEEK_ENV -eq "1") {
        $EnvPairs += "LINGSHU_PASS_DEEPSEEK_ENV=1"
        foreach ($entry in (Get-ChildItem Env: | Where-Object { $_.Name -match '^DEEPSEEK_' })) {
            $EnvPairs += "$($entry.Name)=$($entry.Value)"
        }
    } elseif ($env:LINGSHU_PASS_DEEPSEEK_API_KEY -eq "1" -and $null -ne $env:DEEPSEEK_API_KEY) {
        $EnvPairs += "LINGSHU_PASS_DEEPSEEK_API_KEY=1"
        $EnvPairs += "DEEPSEEK_API_KEY=$($env:DEEPSEEK_API_KEY)"
    }
}

$PrevWslEnv = $env:WSLENV
$PrevHasWslEnv = Test-Path Env:WSLENV
try {
    # Prevent Windows from forwarding any variable listed in WSLENV.
    Remove-Item Env:WSLENV -ErrorAction SilentlyContinue

    $WslInvokeArgs = @("-d", $Distro, "--exec", "/usr/bin/env", "-i") + $EnvPairs + @("/bin/bash", $TargetWsl) + $ForwardArgs
    $EscapedWslArgs = if ($PSVersionTable.PSVersion.Major -lt 7) {
        @($WslInvokeArgs | ForEach-Object { Format-NativeArg -Arg $_ })
    } else {
        $WslInvokeArgs
    }
    & wsl.exe @EscapedWslArgs
    $code = $LASTEXITCODE
} finally {
    if ($PrevHasWslEnv) {
        $env:WSLENV = $PrevWslEnv
    } else {
        Remove-Item Env:WSLENV -ErrorAction SilentlyContinue
    }
}

exit $code
