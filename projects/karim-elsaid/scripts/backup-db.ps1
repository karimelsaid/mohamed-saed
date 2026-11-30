#requires -Version 5.1
<#
.SYNOPSIS
    Creates a local PostgreSQL backup for the Karim Elsaid platform.

.DESCRIPTION
    Loads apps/api/.env, starts the local Prisma Postgres when that is the configured
    database, then runs the Node backup script. The scheduled task calls this wrapper.

.PARAMETER SkipLocalDatabaseStart
    Do not attempt to start the local Prisma Postgres server.
#>
param(
    [switch]$SkipLocalDatabaseStart
)

$ErrorActionPreference = 'Stop'

$repositoryRoot = Split-Path -Parent $PSScriptRoot
$apiDirectory = Join-Path $repositoryRoot 'apps\api'
$environmentFile = Join-Path $apiDirectory '.env'

if (-not (Test-Path $environmentFile)) {
    throw "Environment file not found: $environmentFile"
}

# Load .env into the current process without printing secret values.
foreach ($line in Get-Content -Path $environmentFile) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
        $name = $Matches[1]
        $value = $Matches[2].Trim()

        if (
            ($value.StartsWith('"') -and $value.EndsWith('"')) -or
            ($value.StartsWith("'") -and $value.EndsWith("'"))
        ) {
            $value = $value.Substring(1, $value.Length - 2)
        }

        [Environment]::SetEnvironmentVariable($name, $value, 'Process')
    }
}

$backupDirectory = if ($env:BACKUP_DIR) {
    $env:BACKUP_DIR
} else {
    Join-Path $env:USERPROFILE 'Backups\karim-platform'
}

if (-not (Test-Path $backupDirectory)) {
    New-Item -ItemType Directory -Path $backupDirectory -Force | Out-Null
}

# Keep the backup folder private. Backups contain password hashes and business data.
try {
    icacls $backupDirectory /inheritance:r `
        /grant:r "$($env:USERNAME):(OI)(CI)F" `
        "*S-1-5-18:(OI)(CI)F" `
        "*S-1-5-32-544:(OI)(CI)F" | Out-Null
} catch {
    Write-Warning "Could not restrict permissions on $backupDirectory. Protect this folder manually."
}

Set-Location $apiDirectory

$isLocalDatabase = $env:DATABASE_URL -match 'localhost:51214'

if ($isLocalDatabase -and -not $SkipLocalDatabaseStart) {
    try {
        npx prisma dev --name karim-platform --detach 2>&1 | Out-Null
    } catch {
        Write-Warning 'Could not start the local Prisma Postgres. The backup will try to connect anyway.'
    }
}

node scripts/backup-db.mjs

if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
