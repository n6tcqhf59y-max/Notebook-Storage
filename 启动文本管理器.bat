@echo off
chcp 65001 >nul
title 文本管理器
cd /d "%~dp0"

set "EXE=%~dp0node_modules\electron\dist\Jot.exe"
if not exist "%EXE%" set "EXE=%~dp0node_modules\electron\dist\electron.exe"

if not exist "%EXE%" (
    echo [错误] 找不到 electron，请先在本目录执行: npm install
    pause
    exit /b 1
)

echo 正在启动文本管理器... 关闭此窗口不会退出程序，请直接关掉应用窗口。
echo.

rem 保留控制台窗口，方便看报错；应用本身是独立窗口
"%EXE%" "%~dp0."

if errorlevel 1 (
    echo.
    echo [错误] 程序异常退出，错误码 %errorlevel%
    pause
)
