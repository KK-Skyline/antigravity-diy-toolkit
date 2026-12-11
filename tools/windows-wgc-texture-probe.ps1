[CmdletBinding()]
param([switch]$CompileOnly, [switch]$OfficialComparison)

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
    schemaVersion = $(if ($OfficialComparison) { 5 } else { 2 })
    commit = $env:GITHUB_SHA
    runnerImage = $env:ImageOS
    runnerImageVersion = $env:ImageVersion
    osVersion = [Environment]::OSVersion.Version.ToString()
    status = 'probe_error'
    stage = 'build'
    exitCode = $null
    probe = $null
}
$stderr = $null
if ($OfficialComparison) {
    $report['diagnosticTrace'] = @()
    $report['symbolReceiptSha256'] = $null
}

try {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
    $vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if ($LASTEXITCODE -ne 0 -or -not $vs) { throw 'Visual C++ x64 tools unavailable.' }
    $developerCmd = Join-Path $vs 'Common7/Tools/VsDevCmd.bat'
    $stem = if ($OfficialComparison) { 'windows-wgc-bind-comparison' } else { 'windows-wgc-texture-probe' }
    $source = Join-Path $PSScriptRoot "$stem.cpp"
    $exe = Join-Path $work "$stem.exe"
    $cmd = @'
@echo off
setlocal EnableExtensions DisableDelayedExpansion
call "%CI_WGC_DEV_CMD%" -arch=amd64 -host_arch=amd64 -winsdk=10.0.26100.0
if errorlevel 1 exit /b 1
if defined CI_WGC_SYMBOLS (
    where cl.exe > cl-paths.txt
    if errorlevel 1 exit /b 1
    where link.exe > link-paths.txt
    if errorlevel 1 exit /b 1
    > sdk-version.txt echo %WindowsSDKVersion%
    set "CI_WGC_MAP=/MAP"
)
cl /nologo /std:c++20 /permissive- /EHsc /utf-8 /W4 /WX /O2 /MT /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_WIN32_WINNT=0x0A00 "%CI_WGC_SOURCE%" /link /Brepro /INCREMENTAL:NO %CI_WGC_MAP% User32.lib Gdi32.lib D3D11.lib Dxgi.lib Dwmapi.lib WindowsApp.lib
exit /b %errorlevel%
'@
    [IO.File]::WriteAllText((Join-Path $work 'build.cmd'), $cmd, [Text.Encoding]::ASCII)
    $env:CI_WGC_DEV_CMD = $developerCmd
    $env:CI_WGC_SOURCE = $source
    if ($OfficialComparison) { $env:CI_WGC_SYMBOLS = '1' }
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
        if ($OfficialComparison) { Remove-Item Env:CI_WGC_SYMBOLS }
    }
    if ($OfficialComparison) {
        $report.stage = 'symbol_artifact'
        $symbolDir = Join-Path $work 'symbols'
        $null = New-Item -ItemType Directory -Path $symbolDir -Force
        $map = Join-Path $work "$stem.map"
        $mapText = Get-Content -LiteralPath $map -Raw
        if ($mapText -notmatch '(?m)^\s*Preferred load address is [0-9A-Fa-f]+') { throw 'Missing linker MAP.' }
        Copy-Item -LiteralPath $exe,$map -Destination $symbolDir
        $tools = foreach ($name in @('cl','link')) {
            $path = Get-Content -LiteralPath (Join-Path $work "$name-paths.txt") -TotalCount 1
            $version = [Diagnostics.FileVersionInfo]::GetVersionInfo($path).FileVersion
            [ordered]@{ name = "$name.exe"; version = $version
                sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() }
        }
        $products = foreach ($path in @($exe,$map,$source)) {
            [ordered]@{ name = Split-Path -Leaf $path
                sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() }
        }
        $sdk = (Get-Content -LiteralPath (Join-Path $work 'sdk-version.txt') -Raw).Trim().TrimEnd('\')
        if ($sdk -cnotmatch '^10\.0\.[0-9]+\.[0-9]+$') { throw 'Invalid SDK version.' }
        $receipt = [ordered]@{ commit = $env:GITHUB_SHA; runId = $env:GITHUB_RUN_ID
            runAttempt = $env:GITHUB_RUN_ATTEMPT; runnerImage = $env:ImageOS
            runnerImageVersion = $env:ImageVersion; sdkVersion = $sdk; tools = @($tools); files = @($products) }
        $receiptPath = Join-Path $symbolDir 'build-receipt.json'
        [IO.File]::WriteAllText($receiptPath, ($receipt | ConvertTo-Json -Depth 5), [Text.UTF8Encoding]::new($false))
        $report['symbolReceiptSha256'] = (Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash.ToLowerInvariant()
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

    if ($OfficialComparison -and $report.exitCode -eq -1073741819) {
        $report.stage = 'native_access_violation'
        throw 'Native comparison access violation. See the diagnostic trace and module-relative stack.'
    }
    $report.stage = 'probe_output'
    $native = Get-Content -LiteralPath $stdout -Raw | ConvertFrom-Json -AsHashtable
    if ($OfficialComparison) {
        $names = @('original_popup','popup_without_toolwindow','microsoft_sta_overlapped')
        if ($native.lanes.Count -ne $names.Count -or $native.allWindowsClosed -isnot [bool] -or
            $native.status -cnotin @('binding_observed','no_binding','probe_error')) {
            throw 'Unexpected comparison result.'
        }
        $anyBinding = $false
        $validated = for ($i = 0; $i -lt $names.Count; $i++) {
            $lane = $native.lanes[$i]
            if ($lane.name -cne $names[$i] -or $lane.phase -cnotmatch '^[a-z_]+$' -or
                $lane.apartment -isnot [long] -or $lane.eligible -isnot [bool] -or $lane.closed -isnot [bool] -or
                $lane.exceptionHresult -cnotmatch '^0x[0-9A-F]{8}$' -or $lane.flush -cnotmatch '^0x[0-9A-F]{8}$') {
                throw 'Unexpected comparison lane.'
            }
            $row = [ordered]@{ name = $lane.name; apartment = $lane.apartment; phase = $lane.phase
                exceptionHresult = $lane.exceptionHresult; flush = $lane.flush; eligible = $lane.eligible; closed = $lane.closed }
            foreach ($name in @('original','microsoft')) {
                $binding = $lane[$name]
                if ($binding.stage -cnotmatch '^[a-z_]+$' -or $binding.hresult -cnotmatch '^0x[0-9A-F]{8}$' -or
                    $binding.hasItem -isnot [bool]) { throw 'Unexpected comparison binding.' }
                if ($binding.hresult -ceq '0x00000000' -and $binding.hasItem) { $anyBinding = $true }
                $row[$name] = [ordered]@{ stage = $binding.stage; hresult = $binding.hresult; hasItem = $binding.hasItem }
            }
            $row
        }
        $report.probe = [ordered]@{ allWindowsClosed = $native.allWindowsClosed; lanes = @($validated) }
        if (($native.status -ceq 'binding_observed') -ne ($anyBinding -and $native.allWindowsClosed) -or
            (($report.exitCode -eq 0) -ne ($native.status -ceq 'binding_observed'))) {
            throw 'Comparison status did not match binding and cleanup evidence.'
        }
        $report.status = $native.status
        $report.stage = 'bind_comparison'
        if ($report.status -cne 'binding_observed') { throw 'No WGC binding was demonstrated or cleanup failed.' }
        return
    }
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
        if ($OfficialComparison -and $stderr -and (Test-Path -LiteralPath $stderr -PathType Leaf)) {
            $allowed = '^(wgc-trace [0-9]+ [a-z_]+ [a-z_]+|wgc-av [0-9]+ [1-4] 0xC0000005 [0-9]+|wgc-frame [0-9]{1,2} [A-Za-z0-9_.-]{1,259}\+0x[0-9A-F]{1,16}|wgc-access target=0x[0-9A-F]{16} rip=0x[0-9A-F]{16}|wgc-gpr( r(ax|bx|cx|dx|si|di|bp|sp|[89]|1[0-5])=[0-9A-F]{16}){16})$'
            $report['diagnosticTrace'] = @(Get-Content -LiteralPath $stderr -TotalCount 300 |
                Where-Object { $_ -cmatch $allowed })
        }
        $json = $report | ConvertTo-Json -Depth 5
        [IO.File]::WriteAllText($reportPath, $json, [Text.UTF8Encoding]::new($false))
        $json
        if ($env:GITHUB_STEP_SUMMARY) {
            ('WGC diagnostic: **{0}** (`{1}`). Only self-owned windows are in scope.' -f $report.status, $report.stage) |
                Out-File -LiteralPath $env:GITHUB_STEP_SUMMARY -Append -Encoding utf8
        }
    }
}
