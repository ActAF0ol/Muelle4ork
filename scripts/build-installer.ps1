# Builds the one-step installer: Muelle_<version>_x64-setup.exe.
# Usage: scripts/build-installer.ps1   (from any folder)
# From Linux, scripts/build-installer.sh cross-compiles the same installer.
#
# With TAURI_SIGNING_PRIVATE_KEY (and TAURI_SIGNING_PRIVATE_KEY_PASSWORD) set,
# it also writes the updater signature (<installer>.sig). Without them it
# builds an unsigned installer, fine for local testing.

# Not 'Stop': Windows PowerShell turns cargo's progress on stderr into errors;
# each native step checks $LASTEXITCODE instead.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    $target = (cargo metadata --format-version 1 --no-deps | ConvertFrom-Json).target_directory
    $triple = 'x86_64-pc-windows-msvc'

    cargo build --release -p muelle
    if ($LASTEXITCODE) { throw 'cargo build muelle failed' }

    # The desktop companions: their front end is embedded in muelle-mate.exe,
    # so it is built first.
    $mate = Join-Path $root 'apps/mate'
    if (-not (Test-Path (Join-Path $mate 'node_modules'))) {
        pnpm --dir $mate install --frozen-lockfile
        if ($LASTEXITCODE) { throw 'pnpm install (apps/mate) failed' }
    }
    pnpm --dir $mate exec vite build
    if ($LASTEXITCODE) { throw 'vite build (apps/mate) failed' }
    cargo build --release -p muelle-mate
    if ($LASTEXITCODE) { throw 'cargo build muelle-mate failed' }

    # Tauri bundles sidecars from src-tauri/binaries/<name>-<target triple>.exe.
    $binaries = Join-Path $root 'apps/settings/src-tauri/binaries'
    New-Item -ItemType Directory -Force $binaries -ErrorAction Stop | Out-Null
    foreach ($name in @('muelle', 'muelle-mate')) {
        Copy-Item (Join-Path $target "release/$name.exe") (Join-Path $binaries "$name-$triple.exe") -Force -ErrorAction Stop
    }

    $configs = @('--config', 'src-tauri/tauri.bundle.conf.json')
    if (-not $env:TAURI_SIGNING_PRIVATE_KEY) {
        Write-Warning 'TAURI_SIGNING_PRIVATE_KEY is not set: building without the updater signature.'
        $unsigned = Join-Path $env:TEMP 'muelle-unsigned.conf.json'
        '{ "bundle": { "createUpdaterArtifacts": false } }' | Set-Content -Encoding ascii $unsigned
        $configs += @('--config', $unsigned)
    }

    Push-Location (Join-Path $root 'apps/settings')
    try {
        pnpm tauri build @configs
        if ($LASTEXITCODE) { throw 'tauri build failed' }
    } finally { Pop-Location }

    Get-ChildItem (Join-Path $target 'release/bundle/nsis/*-setup.exe*') |
        Select-Object FullName, @{ n = 'MB'; e = { [math]::Round($_.Length / 1MB, 2) } }
} finally { Pop-Location }
