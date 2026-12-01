<#
.SYNOPSIS
    Copies a build to the staging share.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$BuildDir,
    [string]$Target = "\staging\drops",
    [switch]$WhatIf
)

$ErrorActionPreference = 'Stop'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'

function Copy-Build([string]$From, [string]$To) {
    Write-Host "Copying $From -> $To" -ForegroundColor Cyan
    Get-ChildItem -Path $From -Recurse -File |
        Where-Object { $_.Extension -notin '.pdb', '.tmp' } |
        ForEach-Object { Copy-Item $_.FullName -Destination $To -WhatIf:$WhatIf }
}

try {
    Copy-Build -From $BuildDir -To (Join-Path $Target $stamp)
} catch {
    Write-Error "Deploy failed: $($_.Exception.Message)"
    exit 1
}
