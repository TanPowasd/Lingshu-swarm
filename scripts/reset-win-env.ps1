# Resets the isolated Windows sandbox-home directory under env/win/sandbox-home.
# Compatible with Windows PowerShell 5.1.

[CmdletBinding()]
param(
    [switch]$KeepDotEnv
)

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$SandboxHome = Join-Path $RepoRoot 'env\win\sandbox-home'
$DotEnvBackup = $null
$DotEnvPath = Join-Path $SandboxHome '.dsh\.env'

if ($KeepDotEnv -and (Test-Path -LiteralPath $DotEnvPath)) {
    $DotEnvBackup = Get-Content -LiteralPath $DotEnvPath -Raw -Encoding UTF8
}

if (Test-Path -LiteralPath $SandboxHome) {
    Remove-Item -LiteralPath $SandboxHome -Recurse -Force
}

$Dirs = @(
    $SandboxHome,
    (Join-Path $SandboxHome 'workspace'),
    (Join-Path $SandboxHome 'AppData\Roaming'),
    (Join-Path $SandboxHome 'AppData\Local'),
    (Join-Path $SandboxHome '.config'),
    (Join-Path $SandboxHome '.local\share'),
    (Join-Path $SandboxHome '.local\share\pnpm'),
    (Join-Path $SandboxHome '.local\share\npm'),
    (Join-Path $SandboxHome '.local\state'),
    (Join-Path $SandboxHome '.local\state\pnpm'),
    (Join-Path $SandboxHome '.cache'),
    (Join-Path $SandboxHome '.cache\npm'),
    (Join-Path $SandboxHome '.cache\pnpm'),
    (Join-Path $SandboxHome 'Temp'),
    (Join-Path $SandboxHome '.dsh'),
    (Join-Path $SandboxHome '.agents'),
    (Join-Path $SandboxHome '.claude'),
    (Join-Path $SandboxHome '.codex'),
    (Join-Path $SandboxHome '.corepack')
)
foreach ($Dir in $Dirs) {
    New-Item -ItemType Directory -Path $Dir -Force | Out-Null
}

if ($KeepDotEnv -and $null -ne $DotEnvBackup) {
    Set-Content -LiteralPath $DotEnvPath -Value $DotEnvBackup -Encoding UTF8 -NoNewline
}

Write-Output "Reset Windows sandbox-home at: $SandboxHome"
