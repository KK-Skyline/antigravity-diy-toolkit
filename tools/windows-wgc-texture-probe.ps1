[CmdletBinding()]
param([switch]$CompileOnly)

$ErrorActionPreference = 'Stop'
if (-not $CompileOnly -and ($env:GITHUB_ACTIONS -cne 'true' -or -not $env:RUNNER_TEMP)) {
    throw 'Runtime execution requires a GitHub Actions runner. Use -CompileOnly for a local build.'
}

$work = if ($CompileOnly) { Join-Path $PSScriptRoot 'build-local' } else {
    Join-Path $env:RUNNER_TEMP 'windows-wgc-texture-probe'
}
$null = New-Item -ItemType Directory -Path $work -Force
$reportPath = if (-not $CompileOnly) { Join-Path $env:RUNNER_TEMP 'windows-wgc-texture-probe.json' }
$report = [ordered]@{
    schemaVersion = 2
    commit = $env:GITHUB_SHA
    runnerImage = $env:ImageOS
    runnerImageVersion = $env:ImageVersion
    osVersion = [Environment]::OSVersion.Version.ToString()
    status = 'probe_error'
    stage = 'build'
    exitCode = $null
    probe = $null
}

try {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
    $vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if ($LASTEXITCODE -ne 0 -or -not $vs) { throw 'Visual C++ x64 tools unavailable.' }
    $developerCmd = Join-Path $vs 'Common7/Tools/VsDevCmd.bat'
    $source = Join-Path $PSScriptRoot 'windows-wgc-texture-probe.cpp'
    $exe = Join-Path $work 'windows-wgc-texture-probe.exe'
    $cmd = @'
@echo off
setlocal EnableExtensions DisableDelayedExpansion
call "%CI_WGC_DEV_CMD%" -arch=amd64 -host_arch=amd64 -winsdk=10.0.26100.0
if errorlevel 1 exit /b 1
cl /nologo /std:c++20 /permissive- /EHsc /utf-8 /W4 /WX /O2 /MT /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_WIN32_WINNT=0x0A00 "%CI_WGC_SOURCE%" /link /Brepro /INCREMENTAL:NO User32.lib Gdi32.lib D3D11.lib Dxgi.lib Dwmapi.lib WindowsApp.lib
exit /b %errorlevel%
'@
    [IO.File]::WriteAllText((Join-Path $work 'build.cmd'), $cmd, [Text.Encoding]::ASCII)
    $env:CI_WGC_DEV_CMD = $developerCmd
    $env:CI_WGC_SOURCE = $source
    Push-Location -LiteralPath $work
    try {
        if ($CompileOnly) { & $env:ComSpec /d /c build.cmd }
        else { & $env:ComSpec /d /c build.cmd *> compiler.log }
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) {
            $report.exitCode = $LASTEXITCODE
            throw 'MSVC build or link failed.'
        }
    } finally {
        Pop-Location
        Remove-Item Env:CI_WGC_DEV_CMD, Env:CI_WGC_SOURCE
    }
    if ($CompileOnly) { return }

    $report.stage = 'process_start'
    $stdout = Join-Path $work 'probe.stdout'
    $stderr = Join-Path $work 'probe.stderr'
    $process = Start-Process -FilePath $exe -WorkingDirectory $work -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    try {
        if (-not $process.WaitForExit(30000)) {
            if (-not $process.HasExited) { $process.Kill() }
            $report.status = 'inconclusive'
            $report.stage = 'process_deadline'
            if (-not $process.WaitForExit(3000)) {
                $report.status = 'probe_error'
                $report.stage = 'process_termination'
            }
            throw 'WGC probe hit the watchdog deadline.'
        }
        $report.exitCode = $process.ExitCode
    } finally {
        $process.Dispose()
    }

    $report.stage = 'probe_output'
    $native = Get-Content -LiteralPath $stdout -Raw | ConvertFrom-Json -AsHashtable
    if ($native.status -cnotin @('capability_pass','runner_unsupported','inconclusive','probe_error') -or
        $native.stage -cnotmatch '^[a-z_]+[0-9_]*$' -or $native.hresult -cnotmatch '^0x[0-9A-F]{8}$') {
        throw 'Unexpected native probe result.'
    }
    $report.probe = [ordered]@{ status = $native.status; stage = $native.stage; hresult = $native.hresult }
    foreach ($name in @('producerLevel','receiverLevel','painted','wgcFrames','freshFrames','matched','returned','cloakFlags')) {
        if (($native[$name] -isnot [int] -and $native[$name] -isnot [long]) -or $native[$name] -lt 0) {
            throw 'Unexpected native counter.'
        }
        $report.probe[$name] = $native[$name]
    }
    foreach ($name in @('distinctDevices','sameAdapter','importVerified','adapterSoftwareFlag',
                        'captureClosed','sourceClosed','resourcesReleased',
                        'paintedBeforeBind','compositorFrameReady','rebindAttempted','nonemptyFrameBounds')) {
        if ($native[$name] -isnot [bool]) { throw 'Unexpected native flag.' }
        $report.probe[$name] = $native[$name]
    }
    foreach ($name in @('initialBindHresult','presentFlushHresult','cloakQueryHresult','boundsQueryHresult','rebindHresult')) {
        if ($native[$name] -cnotmatch '^0x[0-9A-F]{8}$') { throw 'Unexpected bind HRESULT.' }
        $report.probe[$name] = $native[$name]
    }
    if ($native.rebindAttempted -and ($native.initialBindHresult -cne '0x80070057' -or
        $native.presentFlushHresult -cne '0x00000000' -or $native.cloakQueryHresult -cne '0x00000000' -or
        $native.boundsQueryHresult -cne '0x00000000' -or $native.cloakFlags -ne 0 -or
        -not ($native.compositorFrameReady -and $native.nonemptyFrameBounds))) {
        throw 'Unexpected window rebind preconditions.'
    }
    if ($native.status -ceq 'capability_pass') {
        $bindPassed = if ($native.rebindAttempted) { $native.rebindHresult -ceq '0x00000000' }
            else { $native.initialBindHresult -ceq '0x00000000' }
        if ($report.exitCode -ne 0 -or $native.stage -cne 'complete' -or
            -not $bindPassed -or $native.hresult -cne '0x00000000' -or $native.painted -ne 6 -or $native.matched -ne 6 -or
            $native.returned -lt $native.matched -or $native.freshFrames -lt $native.returned -or
            $native.wgcFrames -lt $native.freshFrames -or -not ($native.distinctDevices -and
            $native.sameAdapter -and $native.importVerified -and $native.captureClosed -and
            $native.sourceClosed -and $native.resourcesReleased)) {
            throw 'Native success did not meet the capability contract.'
        }
    } elseif ($report.exitCode -ne 1) {
        throw 'Native failure status did not match its exit code.'
    }
    $report.status = $native.status
    $report.stage = $native.stage
    if ($report.status -ceq 'probe_error') { throw 'WGC probe failed its contract or an unexpected API operation.' }
} finally {
    if (-not $CompileOnly) {
        $json = $report | ConvertTo-Json -Depth 5
        [IO.File]::WriteAllText($reportPath, $json, [Text.UTF8Encoding]::new($false))
        $json
        if ($env:GITHUB_STEP_SUMMARY) {
            ('WGC stage 2: **{0}** (`{1}`). This is a synthetic single-window capability check.' -f $report.status, $report.stage) |
                Out-File -LiteralPath $env:GITHUB_STEP_SUMMARY -Append -Encoding utf8
        }
    }
}
