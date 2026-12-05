@chcp 65001 >nul
@echo off
title Antigravity 換膚工具 - 繁體中文 + Wallpaper Engine 桌布
cls

echo ========================================================
echo   Antigravity 換膚工具：繁體中文 + Wallpaper Engine 桌布
echo ========================================================
echo.
echo [1/2] 正在安裝繁體中文化、Wallpaper Engine 桌布與亞克力主題...
node "%~dp0localization_engine.js" --tw --wallpaper %*

if %errorlevel% neq 0 (
    echo.
    echo [錯誤] 安裝失敗，請查看上方訊息。
    echo 提示：
    echo  - 請先完全結束 Antigravity（包含系統匣圖示），或加上 --close-app 參數；
    echo  - 首次安裝或用戶端更新後，確認 app.asar 來源無誤可加上 --confirm-unverified-baseline 參數。
    pause
    exit /b 1
)

echo.
echo [2/2] 安裝完成！
echo ========================================================
echo  [√] 繁體中文化與 Wallpaper Engine 桌布已安裝。
echo  - 之後可點選頂列「視窗」右側的「桌布」按鈕，或按 Ctrl+Alt+W 開啟桌布選擇庫。
echo ========================================================
echo.
echo 請完全關閉並重新啟動 Antigravity 以載入新設定。
echo.
echo 視窗將在 5 秒後自動關閉...
timeout /t 5 >nul
