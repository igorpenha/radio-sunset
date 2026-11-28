@echo off
:: Solicita Admin automaticamente
>nul 2>&1 "%SYSTEMROOT%\system32\cacls.exe" "%SYSTEMROOT%\system32\config\system"
if '%errorlevel%' NEQ '0' ( goto UACPrompt ) else ( goto gotAdmin )
:UACPrompt
    echo Set UAC = CreateObject^("Shell.Application"^) > "%temp%\getadmin.vbs"
    echo UAC.ShellExecute "%~s0", "", "", "runas", 1 >> "%temp%\getadmin.vbs"
    "%temp%\getadmin.vbs" & exit /B
:gotAdmin
    if exist "%temp%\getadmin.vbs" ( del "%temp%\getadmin.vbs" )
    pushd "%CD%" & CD /D "%~dp0"

echo [1/4] Limpando processos antigos...
taskkill /F /IM node.exe /T >nul 2>&1

set "RADIO_DIR=E:\APPS CRIADOS\kilo-space\radio-sunset"
set "LINER_BAT=E:\APPS CRIADOS\kilo-space\liner-sunset\liner-iniciar.bat"

echo [2/4] Iniciando Icecast e Proxy...
start "Radio - Streaming" powershell -NoExit -ExecutionPolicy Bypass -Command "cd '%RADIO_DIR%'; .\start-icecast-proxy.ps1"

echo [3/4] Iniciando Sincronizacao de Tracks...
start "Radio - Metadados" powershell -NoExit -ExecutionPolicy Bypass -Command "cd '%RADIO_DIR%'; .\sync-track.ps1"

echo [4/4] Iniciando WebSite...
start "Radio - WebSite" powershell -NoExit -Command "cd '%RADIO_DIR%'; npm run dev"

echo [EXTRA] Chamando inicializador do Liner...
start "Liner - Player" cmd /k "%LINER_BAT%"

echo.
echo ======================================================
echo SISTEMA DA RADIO E PLAYER ENCAMINHADOS
echo ======================================================
pause
