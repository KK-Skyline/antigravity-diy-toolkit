@chcp 65001 >nul
@echo off
cd /d "%~dp0"
title Antigravity 桌布選擇庫

echo ========================================================
echo   Antigravity 桌布選擇庫 (Wallpaper Hub)
echo ========================================================
echo.
echo [開啟] 通過本機身分驗證後，會以預設瀏覽器開啟桌布選擇庫。
echo [服務] 正在啟動桌布選擇庫本機服務（連接埠 3210）...
echo.
echo  - 瀏覽已訂閱的 Wallpaper Engine 桌布
echo  - 依名稱或工作坊 ID 搜尋，依類型篩選
echo  - 用滑桿調整不透明度、模糊度、亮度、對比與飽和度
echo  - 一鍵套用到 Antigravity
echo.
echo 提示：本視窗是桌布選擇庫的背景服務，使用期間請保持開啟；
echo 不需要時直接關閉本視窗即可結束服務。
echo.
node "%~dp0wallpaper_hub_server.js" --open-browser
