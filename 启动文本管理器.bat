@echo off
cd /d "%~dp0"

set "EXE=%~dp0node_modules\electron\dist\Jot.exe"
if not exist "%EXE%" set "EXE=%~dp0node_modules\electron\dist\electron.exe"

if not exist "%EXE%" (
    echo [error] electron not found. Run npm install in this folder first.
    pause
    exit /b 1
)

rem Forward all arguments (e.g. a document path) after the app directory.
"%EXE%" "%~dp0." %*
