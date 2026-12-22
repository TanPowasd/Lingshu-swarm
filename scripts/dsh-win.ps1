# Isolated Windows launcher for @deepseek-ai/dsh (Windows PowerShell 5.1 compatible)
# Forces all home/config/cache/data/plugin/runtime state into env/win/sandbox-home
# and executes the local isolated Node.js, pnpm, and @deepseek-ai/dsh installation.
#
# Optional switches via environment variables (no param() so CLI flags pass verbatim):
#   LINGSHU_PASS_DEEPSEEK_ENV=1  Preserve ambient DEEPSEEK_* vars (scrubbed by default)
#   LINGSHU_ISOLATE_CWD=1        Run with cwd set to env/win/sandbox-home/workspace
#   LINGSHU_REQUIRE_PWSH7=1      Fail if isolated env/win/pwsh/pwsh.exe is missing

$ErrorActionPreference = 'Stop'
$RawArgs = @($args)

function ConvertTo-Ps5NativeArg {
    param(
        [AllowNull()]
        [string]$Value
    )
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
$EnvWinDir = Join-Path $RepoRoot 'env\win'
$NodeDir = Join-Path $EnvWinDir 'node'
$NodeExe = Join-Path $NodeDir 'node.exe'
$DshBin = Join-Path $EnvWinDir 'node_modules\@deepseek-ai\dsh\lib\bin.js'
$LocalBinDir = Join-Path $EnvWinDir 'node_modules\.bin'
$PnpmBinDir = Join-Path $EnvWinDir 'pnpm\node_modules\.bin'
$Pwsh7Dir = Join-Path $EnvWinDir 'pwsh'
$Pwsh7Exe = Join-Path $Pwsh7Dir 'pwsh.exe'
$Pwsh7Profile = Join-Path $Pwsh7Dir 'profile-utf8.ps1'
$Pwsh7Patch = Join-Path $Pwsh7Dir 'pwsh-sandbox.patch.yml'
$SandboxHome = Join-Path $EnvWinDir 'sandbox-home'
$SandboxWorkspace = Join-Path $SandboxHome 'workspace'

function Insert-Pwsh7PatchArg {
    param(
        [Parameter(Mandatory = $true)][AllowEmptyCollection()][string[]]$CliArgs,
        [Parameter(Mandatory = $true)][string]$PatchPath
    )
    if ($CliArgs.Count -eq 0) {
        return $CliArgs
    }
    $First = $CliArgs[0]
    if ($First -eq 'plugin') {
        return $CliArgs
    }

    $HasProfile = $false
    $SkipPatch = $false
    $ScanIdx = 0
    $InsertAt = 0

    if (-not $First.StartsWith('-')) {
        # Positional form: `dsh <profile> [launcher flags...] [app args...]`
        $HasProfile = $true
        $ScanIdx = 1
        $InsertAt = 1
    }

    $ValueFlags = @('--profile', '--from-default-profile', '--patch')
    $BoolFlags = @('--dump-config', '--dump-config-schema', '--dump-default-config')
    $I = $ScanIdx
    while ($I -lt $CliArgs.Count) {
        $Tok = $CliArgs[$I]
        if ($Tok -eq '--dump-default-config' -or $Tok -eq '-V' -or $Tok -eq '--version') {
            $SkipPatch = $true
            break
        }
        if (-not $HasProfile -and ($Tok -eq '-h' -or $Tok -eq '--help')) {
            $SkipPatch = $true
            break
        }
        if ($Tok -eq '--profile') {
            $HasProfile = $true
            if (($I + 1) -lt $CliArgs.Count) {
                $I += 2
                if ($InsertAt -eq 0) {
                    $InsertAt = $I
                }
                continue
            }
            $I += 1
            continue
        }
        if ($Tok.StartsWith('--profile=')) {
            $HasProfile = $true
            $I += 1
            if ($InsertAt -eq 0) {
                $InsertAt = $I
            }
            continue
        }
        if ($ValueFlags -contains $Tok) {
            if (($I + 1) -lt $CliArgs.Count) {
                $I += 2
            } else {
                $I += 1
            }
            continue
        }
        if ($Tok.StartsWith('--from-default-profile=') -or $Tok.StartsWith('--patch=')) {
            $I += 1
            continue
        }
        if ($BoolFlags -contains $Tok) {
            $I += 1
            continue
        }
        # First unrecognized token starts app arguments.
        break
    }

    if (-not $HasProfile -or $SkipPatch) {
        return $CliArgs
    }

    $Result = @()
    if ($InsertAt -gt 0) {
        $Result += $CliArgs[0..($InsertAt - 1)]
    }
    $Result += @('--patch', $PatchPath)
    if ($InsertAt -lt $CliArgs.Count) {
        $Result += $CliArgs[$InsertAt..($CliArgs.Count - 1)]
    }
    return $Result
}

if (-not (Test-Path -LiteralPath $NodeExe)) {
    throw "Isolated Node.js runtime not found at '$NodeExe'."
}
if (-not (Test-Path -LiteralPath $DshBin)) {
    throw "Isolated @deepseek-ai/dsh entrypoint not found at '$DshBin'."
}

$SandboxDirs = @(
    $SandboxHome,
    $SandboxWorkspace,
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
foreach ($Dir in $SandboxDirs) {
    if (-not (Test-Path -LiteralPath $Dir)) {
        New-Item -ItemType Directory -Path $Dir -Force | Out-Null
    }
}

$OriginalEnv = @{}
$AllProcessEnv = [Environment]::GetEnvironmentVariables('Process')
foreach ($Key in $AllProcessEnv.Keys) {
    $OriginalEnv[$Key] = $AllProcessEnv[$Key]
}

$PassDeepSeekEnv = ($OriginalEnv['LINGSHU_PASS_DEEPSEEK_ENV'] -eq '1')
$IsolateCwd = ($OriginalEnv['LINGSHU_ISOLATE_CWD'] -eq '1')
$RequirePwsh7 = ($OriginalEnv['LINGSHU_REQUIRE_PWSH7'] -eq '1')
$HasPwsh7 = Test-Path -LiteralPath $Pwsh7Exe
if ($RequirePwsh7 -and -not $HasPwsh7) {
    throw "Isolated PowerShell 7.4 LTS not found at '$Pwsh7Exe'. Run .\scripts\setup-pwsh7-win.ps1 first."
}
$StripPrefixes = @('DSH_', 'XDG_', 'PNPM_', 'npm_config_', 'CORDIS_', 'LIVESHARE_', 'LINGSHU_PWSH7_')
if (-not $PassDeepSeekEnv) {
    $StripPrefixes += 'DEEPSEEK_'
}
$StripExact = @(
    'NODE_OPTIONS',
    'NODE_PATH',
    'NODE_EXTRA_CA_CERTS',
    'NODE_REPL_HISTORY',
    'TSX_TSCONFIG_PATH',
    'CLAUDE_CONFIG_DIR',
    'CODEX_HOME',
    'COREPACK_HOME'
)
$GlobalAppData = $OriginalEnv['APPDATA']
$GlobalLocalAppData = $OriginalEnv['LOCALAPPDATA']

$DidPushLocation = $false
$ExitCode = 1
try {
    foreach ($Key in @($OriginalEnv.Keys)) {
        $ShouldStrip = $false
        foreach ($Prefix in $StripPrefixes) {
            if ($Key.StartsWith($Prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
                $ShouldStrip = $true
                break
            }
        }
        if (-not $ShouldStrip) {
            foreach ($Exact in $StripExact) {
                if ($Key.Equals($Exact, [System.StringComparison]::OrdinalIgnoreCase)) {
                    $ShouldStrip = $true
                    break
                }
            }
        }
        if ($ShouldStrip) {
            [Environment]::SetEnvironmentVariable($Key, $null, 'Process')
        }
    }

    # Rebuild PATH with isolated node/dsh/pnpm first and exclude global npm/nodejs bins.
    $FilteredPath = @()
    if ($OriginalEnv.ContainsKey('PATH') -and $OriginalEnv['PATH']) {
        foreach ($Entry in ($OriginalEnv['PATH'] -split ';')) {
            $Trimmed = $Entry.Trim()
            if (-not $Trimmed) { continue }
            $Norm = $Trimmed.TrimEnd('\').ToLowerInvariant()
            if ($GlobalAppData -and $Norm -eq (Join-Path $GlobalAppData 'npm').ToLowerInvariant()) { continue }
            if ($GlobalLocalAppData -and $Norm -eq (Join-Path $GlobalLocalAppData 'pnpm').ToLowerInvariant()) { continue }
            if ($Norm -like '*\program files\nodejs') { continue }
            $FilteredPath += $Trimmed
        }
    }
    $PrependedPaths = @($NodeDir, $LocalBinDir)
    if (Test-Path -LiteralPath $PnpmBinDir) {
        $PrependedPaths += $PnpmBinDir
    }
    if ($HasPwsh7) {
        $PrependedPaths += $Pwsh7Dir
    }
    $IsolatedPath = ($PrependedPaths + $FilteredPath) -join ';'

    $IsolatedEnv = @{
        'HOME'                    = $SandboxHome
        'USERPROFILE'             = $SandboxHome
        'APPDATA'                 = (Join-Path $SandboxHome 'AppData\Roaming')
        'LOCALAPPDATA'            = (Join-Path $SandboxHome 'AppData\Local')
        'XDG_CONFIG_HOME'         = (Join-Path $SandboxHome '.config')
        'XDG_DATA_HOME'           = (Join-Path $SandboxHome '.local\share')
        'XDG_STATE_HOME'          = (Join-Path $SandboxHome '.local\state')
        'XDG_CACHE_HOME'          = (Join-Path $SandboxHome '.cache')
        'TEMP'                    = (Join-Path $SandboxHome 'Temp')
        'TMP'                     = (Join-Path $SandboxHome 'Temp')
        'DSH_HOME'                = (Join-Path $SandboxHome '.dsh')
        'DSH_AGENTS_HOME'         = (Join-Path $SandboxHome '.agents')
        'DSH_TELEMETRY_DISABLED'  = '1'
        'PYTHONUTF8'              = '1'
        'LANG'                    = 'C.UTF-8'
        'CLAUDE_CONFIG_DIR'       = (Join-Path $SandboxHome '.claude')
        'CODEX_HOME'              = (Join-Path $SandboxHome '.codex')
        'COREPACK_HOME'           = (Join-Path $SandboxHome '.corepack')
        'PNPM_HOME'               = (Join-Path $SandboxHome '.local\share\pnpm')
        'npm_config_cache'        = (Join-Path $SandboxHome '.cache\npm')
        'npm_config_userconfig'   = (Join-Path $SandboxHome '.npmrc')
        'npm_config_globalconfig' = (Join-Path $SandboxHome '.npmrc-global')
        'npm_config_store_dir'    = (Join-Path $SandboxHome '.local\share\pnpm\store')
        'npm_config_state_dir'    = (Join-Path $SandboxHome '.local\state\pnpm')
        'npm_config_cache_dir'    = (Join-Path $SandboxHome '.cache\pnpm')
        'npm_config_prefix'       = (Join-Path $SandboxHome '.local\share\npm')
        'PATH'                    = $IsolatedPath
    }
    if ($HasPwsh7) {
        $IsolatedEnv['LINGSHU_PWSH7_PATH'] = $Pwsh7Exe
        $IsolatedEnv['DSH_PWSH_PATH'] = $Pwsh7Exe
        if (Test-Path -LiteralPath $Pwsh7Profile) {
            $IsolatedEnv['LINGSHU_PWSH7_PROFILE'] = $Pwsh7Profile
        }
    }
    if ($SandboxHome -match '^([A-Za-z]:)(\\.*)$') {
        $IsolatedEnv['HOMEDRIVE'] = $Matches[1]
        $IsolatedEnv['HOMEPATH'] = $Matches[2]
    }

    foreach ($Entry in $IsolatedEnv.GetEnumerator()) {
        [Environment]::SetEnvironmentVariable($Entry.Key, $Entry.Value, 'Process')
    }

    if ($IsolateCwd) {
        Push-Location -LiteralPath $SandboxWorkspace
        $DidPushLocation = $true
    }

    $EffectiveArgs = $RawArgs
    if ($HasPwsh7 -and (Test-Path -LiteralPath $Pwsh7Patch)) {
        $EffectiveArgs = @(Insert-Pwsh7PatchArg -CliArgs $RawArgs -PatchPath $Pwsh7Patch)
    } elseif ($RequirePwsh7 -and $HasPwsh7 -and -not (Test-Path -LiteralPath $Pwsh7Patch)) {
        throw "Isolated PowerShell 7 patch overlay not found at '$Pwsh7Patch'. Run .\scripts\setup-pwsh7-win.ps1 -SkipIfPresent to regenerate it."
    } elseif (-not $HasPwsh7 -and $RawArgs.Count -gt 0 -and $RawArgs[0] -ne 'plugin' -and $RawArgs[0] -ne '--version' -and $RawArgs[0] -ne '-V' -and $RawArgs[0] -ne '--help' -and $RawArgs[0] -ne '-h') {
        [Console]::Error.WriteLine("[dsh-win] WARNING: Isolated PowerShell 7.4 LTS not found at '$Pwsh7Exe'. Run .\scripts\setup-pwsh7-win.ps1 to avoid Windows PowerShell 5.1 fallback.")
    }

    $InvokeArgs = @($DshBin) + $EffectiveArgs
    if ($PSVersionTable.PSVersion.Major -lt 7) {
        $InvokeArgs = @($InvokeArgs | ForEach-Object { ConvertTo-Ps5NativeArg -Value $_ })
    }

    $ErrorActionPreference = 'Continue'
    & $NodeExe @InvokeArgs
    $ExitCode = $LASTEXITCODE
}
finally {
    if ($DidPushLocation) {
        Pop-Location
    }
    $CurrentEnv = [Environment]::GetEnvironmentVariables('Process')
    foreach ($Key in @($CurrentEnv.Keys)) {
        if (-not $OriginalEnv.ContainsKey($Key)) {
            [Environment]::SetEnvironmentVariable($Key, $null, 'Process')
        }
    }
    foreach ($Entry in $OriginalEnv.GetEnumerator()) {
        [Environment]::SetEnvironmentVariable($Entry.Key, $Entry.Value, 'Process')
    }
}

exit $ExitCode
