@chcp 65001 >nul
@echo off
title Antigravity 繁體中文化安裝工具

echo.
echo 請選擇左上角品牌顯示方式：
echo [1] 顯示英文 Antigravity（推薦）
echo [2] 不顯示品牌名稱
echo [3] 顯示繁體中文品牌名
set "CHOICE_VAL=1"
set /p "CHOICE_VAL=請輸入選項 [1/2/3]（直接按 Enter 預設為 1）："
set "BRAND_ARG=--brand-title english"
if "%CHOICE_VAL%"=="2" set "BRAND_ARG=--brand-title hidden"
if "%CHOICE_VAL%"=="3" set "BRAND_ARG=--brand-title translated"

echo.
echo [1/2] 正在安裝繁體中文化...
cd /d "%~dp0"
node localization_engine.js --tw %BRAND_ARG% %*

if %errorlevel% neq 0 (
    echo.
    echo 錯誤：中文化安裝失敗，請確認已安裝 Node.js，並先完全結束 Antigravity（或加上 --close-app）。
    pause
    exit /b 1
)

echo.
echo [2/2] 完成！
echo.
echo 提示：繁體中文化已成功安裝。
echo.
echo 視窗將在 5 秒後自動關閉...
timeout /t 5
