# Cleanup old logs - PowerShell sample
param(
    [string]$Path = "$env:TEMP\logs",
    [int]$Days = 30
)

$cutoff = (Get-Date).AddDays(-$Days)

Get-ChildItem -Path $Path -Filter *.log -Recurse |
    Where-Object { $_.LastWriteTime -lt $cutoff } |
    ForEach-Object {
        Write-Host "Removing $($_.FullName)" -ForegroundColor Yellow
        Remove-Item $_.FullName -WhatIf
    }
