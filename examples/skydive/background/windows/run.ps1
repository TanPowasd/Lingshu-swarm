# Use only the fixture hosted on the non-input desktop.
[CmdletBinding()]
param(
    [ValidateRange(1, 10)]
    [int]$Repeat = 1,
    [switch]$IncludeFocusControl
)
$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitProcess -or $env:OS -ne 'Windows_NT') {
    throw 'Use 64-bit PowerShell on Windows x64.'
}
$sdkRoot = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft SDKs\Windows'
$importer = Get-ChildItem -Path (Join-Path $sdkRoot '*\bin\*\x64\TlbImp.exe') -File |
    Sort-Object -Property FullName -Descending | Select-Object -First 1
if (-not $importer) { throw 'Install the Windows .NET Framework SDK tools (x64 TlbImp.exe).' }
$path = (New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot 'obj\Interop')).FullName
$dll = Join-Path $path 'UIAutomationClient.Interop.dll'
$probe = Join-Path $PSScriptRoot 'bin\Release\net10.0-windows\WindowProbe.dll'
$oldHome = $env:DOTNET_CLI_HOME
$oldTelemetry = $env:DOTNET_CLI_TELEMETRY_OPTOUT
$oldLogo = $env:DOTNET_NOLOGO
try {
    $env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
    $env:DOTNET_NOLOGO = '1'
    $env:DOTNET_CLI_HOME = $path
    & $importer.FullName (Join-Path $env:SystemRoot 'System32\UIAutomationCore.dll') "/out:$dll" /namespace:Uia /machine:X64 /nologo /silent | Out-Host
    if ($LASTEXITCODE) { throw 'UI Automation type library import failed.' }
    & dotnet build (Join-Path $PSScriptRoot 'WindowProbe.csproj') -c Release --source $path --verbosity quiet --nologo -p:UseSharedCompilation=false | Out-Host
    if ($LASTEXITCODE) { throw 'Could not build WindowProbe.' }
    $trials = @()
    $modes = @('quiet')
    if ($IncludeFocusControl) { $modes += 'auto' }
    foreach ($mode in $modes) {
        foreach ($case in @('invoke', 'value', 'scroll')) {
            for ($i = 0; $i -lt $Repeat; $i++) {
                $report = & dotnet $probe $case $mode
                if ($LASTEXITCODE) { throw "Probe failed for $case ($mode)." }
                $trial = ($report -join [Environment]::NewLine) | ConvertFrom-Json
                $trials += $trial
            }
        }
    }
    ConvertTo-Json -InputObject $trials -Depth 6
} finally {
    $env:DOTNET_CLI_HOME = $oldHome
    $env:DOTNET_CLI_TELEMETRY_OPTOUT = $oldTelemetry
    $env:DOTNET_NOLOGO = $oldLogo
}
