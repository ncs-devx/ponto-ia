@echo off
setlocal DisableDelayedExpansion
title Ponto IA
if not exist "%~dp0server.mjs" (
    echo Extraia o ZIP inteiro antes de abrir o Ponto IA.
    echo Abra este arquivo dentro da pasta extraida.
    pause
    exit /b 1
)
if /i "%~1"=="--servidor" goto localizar_node
if /i "%~1"=="--navegador" goto localizar_node
if not exist "%~dp0Ponto IA.exe" (
    echo Extraia todos os arquivos do ZIP para iniciar o aplicativo.
    pause
    exit /b 1
)
start "" "%~dp0Ponto IA.exe"
exit /b 0

:localizar_node
set "PONTO_NODE="
for /f "delims=" %%I in ('where.exe node.exe 2^>nul') do if not defined PONTO_NODE set "PONTO_NODE=%%I"
if not defined PONTO_NODE if exist "%ProgramFiles%\nodejs\node.exe" set "PONTO_NODE=%ProgramFiles%\nodejs\node.exe"
if not defined PONTO_NODE for /f "delims=" %%I in ('powershell.exe -NoProfile -Command "Get-AppxPackage -Name OpenAI.CodexPrimaryRuntime* | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' }"') do if not defined PONTO_NODE if exist "%%I" set "PONTO_NODE=%%I"
if not defined PONTO_NODE (
    echo Instale o Node.js LTS em https://nodejs.org/ e abra esta janela novamente.
    if /i not "%~1"=="--servidor" pause
    exit /b 1
)
if not defined PONTO_CODEX_EXE for /f "delims=" %%I in ('powershell.exe -NoProfile -Command "Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'app\resources\codex.exe' }"') do if not defined PONTO_CODEX_EXE if exist "%%I" set "PONTO_CODEX_EXE=%%I"
if /i "%~1"=="--servidor" goto executar_servidor
"%PONTO_NODE%" "%~dp0server.mjs" --open
if errorlevel 1 pause
exit /b %errorlevel%

:executar_servidor
"%PONTO_NODE%" "%~dp0server.mjs" --managed-desktop
exit /b %errorlevel%
