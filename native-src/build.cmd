@echo off
setlocal EnableExtensions DisableDelayedExpansion
if not defined W2_NODE_SDK set "W2_NODE_SDK=%LOCALAPPDATA%\node-gyp\Cache\24.13.0"
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" 10.0.26100.0 -vcvars_ver=14.44
if errorlevel 1 exit /b 1
if /I not "%VCToolsVersion%"=="14.44.35207" exit /b 1
if /I not "%WindowsSDKVersion%"=="10.0.26100.0\" exit /b 1
cl /nologo /std:c++20 /permissive- /EHsc /utf-8 /W4 /WX /O2 /MT /LD /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_WIN32_WINNT=0x0A00 /DNAPI_VERSION=8 /I"%W2_NODE_SDK%\include\node" owned_preview.cpp preview_capture.cpp preview_driver.cpp signature_verify.cpp napi_driver.cpp /link /Brepro /INCREMENTAL:NO /OUT:driver.node /DELAYLOAD:node.exe "%W2_NODE_SDK%\x64\node.lib" Delayimp.lib User32.lib Dwmapi.lib D3D11.lib Dxgi.lib WindowsApp.lib Advapi32.lib Wintrust.lib Crypt32.lib
exit /b %errorlevel%
