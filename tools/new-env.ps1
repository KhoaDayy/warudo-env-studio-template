<#
.SYNOPSIS
  Starts (or resumes) one environment job end to end: brief -> art direction -> ... -> verified .warudo.

.DESCRIPTION
  Runs the environment check, then opens Claude Code at the project root with the
  /warudo-env-production workflow and your arguments. Unity must already have this project open with the
  MCP for Unity server started; Warudo must be running with the MCP Bridge asset for the export stage.

.EXAMPLE
  pwsh tools/new-env.ps1 -Brief "rainy night ramen shop, neon signs, steam" -EnvName RamenNight
.EXAMPLE
  pwsh tools/new-env.ps1 -EnvName RamenNight            # resume
.EXAMPLE
  pwsh tools/new-env.ps1 -Brief "..." -Profile draft -Backend claude -StopAfter blockout
#>
param(
    [string]$Brief,
    [string]$EnvName,
    [ValidateSet('draft', 'standard', 'hero')][string]$Profile = 'standard',
    [ValidateSet('auto', 'codex', 'claude')][string]$Backend = 'auto',
    [string]$StopAfter,
    [string[]]$Only,
    [string[]]$References,
    [switch]$LaunchWarudo,
    [switch]$NoExport,
    [string]$Author,
    [string]$Version = '0.1.0'
)
#Requires -Version 7.3
$ErrorActionPreference = 'Stop'
if (-not $Brief -and -not $EnvName) { throw 'Give -Brief for a new environment or -EnvName to resume one.' }
if ($EnvName -and $EnvName -notmatch '^[A-Za-z][A-Za-z0-9]{1,39}$') { throw 'EnvName must be PascalCase letters/digits (it becomes Assets/<EnvName>).' }

$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    $envCheck = '.claude/skills/warudo-env-production/scripts/harness_env.py'
    if (Get-Command uv -ErrorAction SilentlyContinue) { uv run --no-project python -I $envCheck } else { python -I $envCheck }
    if ($LASTEXITCODE -ne 0) { throw 'Environment check failed. Fix the PROBLEM lines above, then run again.' }

    $a = [ordered]@{ profile = $Profile; backend = $Backend; version = $Version }
    if ($Brief) { $a.brief = $Brief }
    if ($EnvName) { $a.envName = $EnvName }
    if ($StopAfter) { $a.stopAfter = $StopAfter }
    if ($Only) { $a.only = $Only }
    if ($References) { $a.references = $References }
    if ($LaunchWarudo) { $a.launchWarudo = $true }
    if ($NoExport) { $a.exportToWarudo = $false }
    if ($Author) { $a.author = $Author }
    $json = $a | ConvertTo-Json -Compress -Depth 4

    Write-Host ''
    Write-Host 'Before continuing make sure:' -ForegroundColor Cyan
    Write-Host '  1. Unity 2021.3.45f2 has THIS project open and MCP for Unity -> Start Server is running.'
    Write-Host '  2. Warudo is running with the MCP Bridge asset (needed at the export stage).'
    Write-Host ''
    Write-Host "Launching: claude `"/warudo-env-production $json`"" -ForegroundColor DarkGray
    claude "/warudo-env-production $json"
} finally { Pop-Location }
