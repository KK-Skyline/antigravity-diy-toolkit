@chcp 65001 >nul
@echo off
title Antigravity - Skin + Wallpaper Engine (English UI)
cls

echo ========================================================
echo   Antigravity skin + Wallpaper Engine background
echo   The interface stays in English.
echo ========================================================
echo.
echo [1/2] Installing the acrylic skin and Wallpaper Engine background...
node "%~dp0localization_engine.js" --wallpaper --only-skin %*

if %errorlevel% neq 0 (
    echo.
    echo [Error] Install failed. See the messages above.
    echo Tips:
    echo  - Quit Antigravity completely, including the tray icon, or add --close-app;
    echo  - On first install or after a client update, add --confirm-unverified-baseline
    echo    once you have checked where app.asar came from.
    pause
    exit /b 1
)

echo.
echo [2/2] Done.
echo ========================================================
echo  [OK] Skin and Wallpaper Engine background installed.
echo  - Open Wallpaper Hub from the Wallpaper button next to "Window"
echo    in the title bar, or press Ctrl+Alt+W.
echo ========================================================
echo.
echo Restart Antigravity to load the new look.
echo.
echo This window closes in 5 seconds...
timeout /t 5 >nul
