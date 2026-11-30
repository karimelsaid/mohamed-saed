#requires -Version 5.1
<#
.SYNOPSIS
    Registers the daily database backup task in Windows Task Scheduler.

.DESCRIPTION
    Creates (or updates) a task that runs scripts/backup-db.ps1 every day at the given
    time. The task runs as the current user and only while that user is logged on unless
    you register it with stored credentials.

.PARAMETER Time
    Daily start time in 24-hour HH:mm format. Defaults to 02:00.

.PARAMETER TaskName
    Scheduled task name. Defaults to KarimPlatform-DB-Backup.
#>
param(
    [string]$Time = '02:00',
    [string]$TaskName = 'KarimPlatform-DB-Backup'
)

$ErrorActionPreference = 'Stop'

$wrapper = Join-Path $PSScriptRoot 'backup-db.ps1'

if (-not (Test-Path $wrapper)) {
    throw "Backup wrapper not found: $wrapper"
}

$action = New-ScheduledTaskAction `
    -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$wrapper`""

$trigger = New-ScheduledTaskTrigger -Daily -At $Time

$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1)

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Description 'Daily PostgreSQL backup for the Karim Elsaid platform' `
    -Force | Out-Null

Write-Host "Registered scheduled task '$TaskName' at $Time every day."
Write-Host "Check it with: Get-ScheduledTask -TaskName '$TaskName'"
Write-Host "Run it now with: Start-ScheduledTask -TaskName '$TaskName'"
