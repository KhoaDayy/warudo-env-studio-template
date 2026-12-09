<#
.SYNOPSIS
  Checks that this machine can run the Warudo environment harness.
.EXAMPLE
  pwsh tools/doctor.ps1
#>
#Requires -Version 7.3
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    $envCheck = '.claude/skills/warudo-env-production/scripts/harness_env.py'
    if (Get-Command uv -ErrorAction SilentlyContinue) { uv run --no-project python -I $envCheck } else { python -I $envCheck }
    exit $LASTEXITCODE
} finally { Pop-Location }
