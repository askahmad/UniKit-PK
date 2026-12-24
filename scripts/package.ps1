<#
.SYNOPSIS
  Validates version parity, runs Node unit tests + syntax checks, and packages
  UniKit PK into a clean Chrome Web Store zip inside dist/.
#>
$ErrorActionPreference = 'Stop'

$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$manifest = Get-Content (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
$version = $manifest.version

Write-Host "==> Checking version parity (manifest v$version)..."
$popupHtml = Get-Content (Join-Path $root 'popup\popup.html') -Raw
if ($popupHtml -notmatch "v$([regex]::Escape($version))") {
  throw "Version mismatch: popup/popup.html does not contain v$version"
}

Write-Host "==> Validating registry.json & adapter paths..."
$registry = Get-Content (Join-Path $root 'registry.json') -Raw | ConvertFrom-Json
foreach ($uni in $registry.universities) {
  $adapterPath = Join-Path $root ($uni.adapter -replace '/', '\')
  if (-not (Test-Path $adapterPath)) {
    throw "Missing adapter file referenced in registry.json: $($uni.adapter)"
  }
}

Write-Host "==> Checking JS syntax..."
$classicScripts = @(
  'core\badge-worker.js',
  'core\storage.js',
  'core\dom-helpers.js',
  'core\survey-engine.js',
  'core\attendance-engine.js',
  'core\ui-injector.js',
  'core\loader.js',
  'popup\popup.js'
)
foreach ($rel in $classicScripts) {
  node --check (Join-Path $root $rel)
  if ($LASTEXITCODE -ne 0) { throw "Syntax error in $rel" }
}

Write-Host "==> Running Node unit tests..."
node --test (Join-Path $root 'tests\kfueit-engines.test.mjs')
if ($LASTEXITCODE -ne 0) { throw "Unit tests failed." }

Write-Host "==> Building Chrome Web Store zip..."
$distDir = Join-Path $root 'dist'
$stageDir = Join-Path $distDir '_stage'
$zipPath = Join-Path $distDir "unikit-pk-v$version.zip"

if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

$includeItems = @('manifest.json', 'registry.json', 'core', 'adapters', 'popup', 'README.md', 'CONTRIBUTING.md')
foreach ($item in $includeItems) {
  $src = Join-Path $root $item
  if (Test-Path $src) {
    Copy-Item -Path $src -Destination (Join-Path $stageDir $item) -Recurse -Force
  }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)
Remove-Item -Recurse -Force $stageDir

Write-Host "OK! Built clean package: $zipPath"