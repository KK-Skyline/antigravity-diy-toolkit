@chcp 65001 >nul
@echo off
cd /d "%~dp0"
title Antigravity Wallpaper Hub

echo ========================================================
echo   Antigravity Wallpaper Hub
echo ========================================================
echo.
echo [Open]    Your default browser opens once this machine is verified.
echo [Service] Starting the local Wallpaper Hub service on port 3210...
echo.
echo  - Browse your subscribed Wallpaper Engine wallpapers
echo  - Search by title or Workshop ID and filter by type
echo  - Tune opacity, blur, brightness, contrast and saturation
echo  - Apply to Antigravity in one click
echo.
echo Keep this window open while you use Wallpaper Hub.
echo Close it to stop the service.
echo.
node "%~dp0wallpaper_hub_server.js" --open-browser
