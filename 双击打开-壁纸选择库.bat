@chcp 65001 >nul
@echo off
cd /d "%~dp0"
title Antigravity 壁纸选择库

echo ========================================================
echo   Antigravity 壁纸选择库 (Wallpaper Hub)
echo ========================================================
echo.
echo [打开] 本机身份验证通过后会打开默认浏览器。
echo.
echo [服务] 正在启动壁纸选择库本地服务 (端口 3210)...
echo.
echo ========================================================
echo  - 浏览已订阅的壁纸
echo  - 封面实时检索与分类筛选
echo  - 可视化滑块调节透明度与模糊度
echo  - 一键应用到 Antigravity
echo ========================================================
echo.
echo 提示：本窗口为壁纸库后台服务，请保持开启。
echo （不需要使用壁纸库时，随时关闭本窗口即可退出服务）
echo.
node "%~dp0wallpaper_hub_server.js" --open-browser
