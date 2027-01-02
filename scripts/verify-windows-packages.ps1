# SPDX-License-Identifier: GPL-3.0-or-later
# Run on an isolated disposable hosted Windows runner only.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Requires a disposable hosted runner' }
Remove-Item Env:MOVIRUNE_ACCOUNT_ORIGIN,Env:MOVIRUNE_ALPHA_ACCOUNT_ORIGIN,Env:MOVIRUNE_DISABLE_ACCOUNT -ErrorAction SilentlyContinue
$stage = Join-Path $env:RUNNER_TEMP ('account-' + [guid]::NewGuid())
New-Item -Type Directory -Path $stage | Out-Null
$exe = (Get-Item target/release/bundle/nsis/*.exe).FullName
$msi = (Get-Item target/release/bundle/msi/*.msi).FullName
function Invoke-Checked($file, $arguments, $expected = 0) {
    $process = Start-Process -FilePath $file -ArgumentList $arguments -PassThru
    if (!$process.WaitForExit(180000) -or $process.ExitCode -ne $expected) { throw "Unexpected result for $file ($($process.ExitCode))" }
}
Invoke-Checked $exe "/S /D=$stage\nsis"
Invoke-Checked msiexec.exe "/a `"$msi`" /qn TARGETDIR=`"$stage\msi`""
foreach ($format in 'nsis','msi') {
    $apps = @(Get-ChildItem "$stage\$format" -Recurse -File -Filter '*.exe' | Where-Object { $_.BaseName -in 'Movirune','movirune-desktop' })
    if ($apps.Count -ne 1) { throw "Missing or ambiguous $format executable" }
    $mpv = @(Get-ChildItem "$stage\$format" -Recurse -File -Filter 'mpv.exe')
    if ($mpv.Count -lt 1) { throw "Missing bundled mpv.exe in $format payload" }
    Invoke-Checked $apps[0].FullName '--verify-official-account'
    $env:MOVIRUNE_DISABLE_ACCOUNT = '1'
    Invoke-Checked $apps[0].FullName '--verify-official-account' 1
    Remove-Item Env:MOVIRUNE_DISABLE_ACCOUNT
}
