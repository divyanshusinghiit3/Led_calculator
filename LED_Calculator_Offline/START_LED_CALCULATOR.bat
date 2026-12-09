@echo off
title LED Strip Stock-Cut Optimizer (Offline)
cd /d "%~dp0"
echo ==========================================================
echo   Starting LED Strip Stock-Cut Optimizer...
echo   100%% Offline Mode - No Internet Connection Required
echo ==========================================================
REM Locate web app root folder
set "APP_DIR=%~dp0"
if not exist "%APP_DIR%index.html" (
    if exist "%~dp0..\LED_Calculator_Offline\index.html" (
        set "APP_DIR=%~dp0..\LED_Calculator_Offline\"
    ) else if exist "%~dp0..\dist\index.html" (
        set "APP_DIR=%~dp0..\dist\"
    )
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Folder "%APP_DIR%"
if %errorlevel% neq 0 (
    echo.
    echo PowerShell server could not start. Trying direct browser fallback...
    if exist "%APP_DIR%index.html" (
        start "" "%APP_DIR%index.html"
    ) else if exist "%~dp0index.html" (
        start "" "%~dp0index.html"
    )
    pause
)
