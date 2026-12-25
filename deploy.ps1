<#
.SYNOPSIS
    Build and deploy Karamawy (Kenouz) to production server (192.64.80.27).
.EXAMPLE
    .\deploy.ps1              # Full build + deploy
    .\deploy.ps1 -SkipBuild   # Deploy Backend/dist without rebuilding Angular
    .\deploy.ps1 -InstallDeps # Also run npm install --omit=dev on server
#>
param(
    [switch]$SkipBuild,
    [switch]$InstallDeps
)

$ErrorActionPreference = 'Stop'

$ProjectRoot = $PSScriptRoot
$BackendDir  = Join-Path $ProjectRoot 'Backend'
$Server      = 'root@192.64.80.27'
$RemoteDir   = '/var/www/kenouz'
$ArchivePath = Join-Path $env:TEMP 'kenouz-update.tar.gz'
$RemoteTar   = '/tmp/kenouz-update.tar.gz'

function Assert-LastExit {
    param([string]$StepName)
    if ($LASTEXITCODE -ne 0) {
        throw "Failed at step: $StepName (exit code $LASTEXITCODE)"
    }
}

Push-Location $ProjectRoot
try {
    if (-not $SkipBuild) {
        Write-Host '==> [1/4] Building Angular production bundle (npm run build:prod)...' -ForegroundColor Cyan
        npm run build:prod
        Assert-LastExit 'Angular build (npm run build:prod)'
    } else {
        Write-Host '==> [1/4] Skipping Angular build (-SkipBuild)' -ForegroundColor Yellow
    }

    if (-not (Test-Path (Join-Path $BackendDir 'dist\browser\index.csr.html'))) {
        throw 'Backend\dist\browser\index.csr.html not found. Run without -SkipBuild first.'
    }

    Write-Host '==> [2/4] Packing compact Backend update archive...' -ForegroundColor Cyan
    if (Test-Path $ArchivePath) { Remove-Item -Force $ArchivePath }

    # GNU tar treats 'C:' in absolute paths as a remote host and needs --force-local;
    # bsdtar (Windows tar.exe) does not support that flag.
    $tarVersion = (tar --version 2>&1 | Select-Object -First 1) -join ' '
    $tarArgs = @('-czf', $ArchivePath, '-C', $BackendDir)
    if ($tarVersion -match 'GNU tar') { $tarArgs += '--force-local' }
    $tarArgs += @(
        '--exclude=node_modules',
        '--exclude=uploads',
        '--exclude=backups',
        '--exclude=output.json',
        '--exclude=output_raw.json',
        '--exclude=output_full.json',
        '--exclude=requests.log',
        '--exclude=*.log',
        '--exclude=*.mp3',
        '--exclude=*.traineddata',
        '--exclude=quranic-data',
        '--exclude=.env',
        '--exclude=.env.*',
        '--exclude=.git',
        '--exclude=.DS_Store',
        '--exclude=package-lock.json',
        '--exclude=dist/browser/static',
        '--exclude=dist/browser/assets/data',
        '--exclude=dist/browser/assets/libarchive',
        '--exclude=dist/browser/assets/fonts',
        '--exclude=dist/browser/assets/hassan-saleh-profile.jpeg',
        '--exclude=dist/browser/json',
        '--exclude=dist/browser/karim_mohamed.png',
        '--exclude=dist/browser/spanar*.png',
        '--exclude=dist/browser/panar*.png',
        '--exclude=dist/browser/panar*.jpg',
        '--exclude=dist/browser/media',
        '.'
    )
    tar @tarArgs
    Assert-LastExit 'tar archive creation'

    $sizeMB = [math]::Round((Get-Item $ArchivePath).Length / 1MB, 2)
    Write-Host "    Archive size: $sizeMB MB" -ForegroundColor Green

    Write-Host "==> [3/4] Uploading archive to $Server..." -ForegroundColor Cyan
    scp -o BatchMode=yes $ArchivePath "${Server}:${RemoteTar}"
    Assert-LastExit 'scp upload'

    Write-Host '==> [4/4] Extracting, fixing permissions, and restarting server...' -ForegroundColor Cyan
    $npmStep = if ($InstallDeps) { 'npm install --omit=dev && ' } else { '' }
    $remoteCmd = @(
        "rm -f $RemoteDir/dist/browser/chunk-*.js $RemoteDir/dist/browser/main-*.js $RemoteDir/dist/browser/styles-*.css $RemoteDir/dist/browser/polyfills-*.js $RemoteDir/dist/server/*.mjs"
        "tar -xzf $RemoteTar -C $RemoteDir"
        "rm -f $RemoteTar"
        "chmod 755 $RemoteDir"
        "chown -R www-data:www-data $RemoteDir/dist"
        "chmod -R 755 $RemoteDir/dist"
        "cd $RemoteDir"
        "${npmStep}pm2 restart ecosystem.config.js --update-env"
        "nginx -s reload"
        "sleep 6"
        "curl -sSI https://karamawy.com | head -n 5"
    ) -join ' && '

    ssh -o BatchMode=yes $Server $remoteCmd
    Assert-LastExit 'remote deploy'

    Write-Host '==> Deploy completed successfully! (https://karamawy.com)' -ForegroundColor Green
}
finally {
    if (Test-Path $ArchivePath) {
        Remove-Item -Force -ErrorAction SilentlyContinue $ArchivePath
    }
    Pop-Location
}
