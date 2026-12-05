@chcp 65001 >nul
@echo off
title Antigravity - Restore Official Files

echo.
echo [1/2] Restoring the saved official baseline...
node "%~dp0localization_engine.js" --huifu %*

if %errorlevel% neq 0 (
    echo.
    echo [Error] Restore failed. See the messages above.
    echo Tip: quit Antigravity first, or add --close-app.
    pause
    exit /b 1
)

echo.
echo [2/2] Restore complete. Antigravity is back to its original files.
echo.
echo This window closes in 5 seconds...
timeout /t 5 >nul
