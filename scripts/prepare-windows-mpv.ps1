# SPDX-License-Identifier: GPL-3.0-or-later
# Prepare the bundled Windows mpv runtime for Movirune installers.
$ErrorActionPreference = 'Stop'
choco install mpv -y --no-progress
$candidates = @()
$chocoRoot = Join-Path $env:ProgramData 'chocolatey\lib\mpv'
if (Test-Path $chocoRoot) { $candidates += Get-ChildItem $chocoRoot -Recurse -File -Filter 'mpv.exe' }
$candidates += Get-Command mpv -ErrorAction SilentlyContinue | ForEach-Object { Get-Item $_.Source }
$real = $candidates | Where-Object { $_.FullName -notmatch '\\bin\\mpv\.exe$' -or (Split-Path $_.FullName) -notmatch 'chocolatey\\bin$' } | Select-Object -First 1
if (-not $real) { $real = $candidates | Select-Object -First 1 }
if (-not $real -or -not (Test-Path $real.FullName)) { throw 'mpv executable was not installed by Chocolatey.' }
$target = Join-Path $PSScriptRoot '..\apps\desktop\src-tauri\mpv'
New-Item -ItemType Directory -Force -Path $target | Out-Null
Get-ChildItem (Split-Path $real.FullName) -File | ForEach-Object { Copy-Item $_.FullName (Join-Path $target $_.Name) -Force }
if (-not (Test-Path (Join-Path $target 'mpv.exe'))) { throw 'mpv.exe is missing from the Windows runtime staging directory.' }
Write-Host "Bundled mpv runtime prepared at $target"
Get-ChildItem $target | Select-Object Name, Length
