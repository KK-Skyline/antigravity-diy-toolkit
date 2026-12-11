$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'This probe is restricted to a Windows GitHub Actions runner.'
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DesktopPreflight {
    [DllImport("user32.dll", SetLastError=true)]
    public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int index);
    [DllImport("d3d11.dll")]
    private static extern int D3D11CreateDevice(IntPtr adapter, uint driver, IntPtr software,
        uint flags, IntPtr levels, uint levelCount, uint sdk, out IntPtr device,
        out uint featureLevel, out IntPtr context);
    public static string[] Probe(uint driver) {
        IntPtr device = IntPtr.Zero, context = IntPtr.Zero;
        uint level = 0;
        try {
            int hr = D3D11CreateDevice(IntPtr.Zero, driver, IntPtr.Zero, 0x20,
                IntPtr.Zero, 0, 7, out device, out level, out context);
            return new string[] { "0x" + ((uint)hr).ToString("X8"), "0x" + level.ToString("X4"),
                (hr >= 0 && device != IntPtr.Zero).ToString() };
        } finally {
            if (context != IntPtr.Zero) Marshal.Release(context);
            if (device != IntPtr.Zero) Marshal.Release(device);
        }
    }
}
'@

$desktop = [DesktopPreflight]::OpenInputDesktop(0, $false, 1)
$desktopError = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
$desktopOpen = $desktop -ne [IntPtr]::Zero
if ($desktopOpen) {
    if (-not [DesktopPreflight]::CloseDesktop($desktop)) { throw 'CloseDesktop failed.' }
}
$hardware = [DesktopPreflight]::Probe(1)
$warp = [DesktopPreflight]::Probe(5)
$sessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
$record = [ordered]@{
    schemaVersion = 1
    commit = $env:GITHUB_SHA
    runnerImage = $env:ImageOS
    runnerImageVersion = $env:ImageVersion
    osVersion = [Environment]::OSVersion.Version.ToString()
    sessionId = $sessionId
    userInteractive = [Environment]::UserInteractive
    inputDesktopOpened = $desktopOpen
    inputDesktopError = $(if ($desktopOpen) { 0 } else { $desktopError })
    displayWidth = [DesktopPreflight]::GetSystemMetrics(0)
    displayHeight = [DesktopPreflight]::GetSystemMetrics(1)
    hardwareDevice = @{ hresult = $hardware[0]; featureLevel = $hardware[1]; created = $hardware[2] -eq 'True' }
    softwareWarpDevice = @{ hresult = $warp[0]; featureLevel = $warp[1]; created = $warp[2] -eq 'True' }
    graphicsAdapters = @(Get-CimInstance Win32_VideoController | Select-Object Name, DriverVersion, Status)
    capabilityStatus = 'preflight_only_not_product_acceptance'
    notTested = @('visible_window_and_compositor', 'WGC_frames', 'shared_textures', 'Wallpaper_Engine',
        'Antigravity_workbench', 'trusted_presentation_settlement', 'audio_driven_visuals')
}
$resultPath = Join-Path $env:RUNNER_TEMP 'windows-desktop-preflight.json'
$json = $record | ConvertTo-Json -Depth 6
[IO.File]::WriteAllText($resultPath, $json, [Text.UTF8Encoding]::new($false))
$json
@"
## Windows desktop capability preflight

Input desktop accessible: $desktopOpen; process session: $sessionId.
D3D11 hardware device: $($hardware[2]), feature level: $($hardware[1]), HRESULT: $($hardware[0]).
D3D11 WARP software device: $($warp[2]), feature level: $($warp[1]).

This run only measures prerequisites. A green job does not confirm real GPU rendering,
window capture, texture sharing, Wallpaper Engine playback or Antigravity application.
Those tests have not run. No user wallpaper, credentials or desktop pixels were collected.
"@ | Out-File -FilePath $env:GITHUB_STEP_SUMMARY -Append -Encoding utf8
