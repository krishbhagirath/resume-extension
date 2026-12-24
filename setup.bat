@echo off
REM One-time setup for Resumax on Windows. Safe to run again.
setlocal
title Resumax setup
cd /d "%~dp0"
echo.
echo   Resumax setup
echo   This takes a few minutes the first time. You can leave it running.
echo.

REM Windows can't handle very long file paths, and some parts have long names
for %%I in ("%~dp0.") do set "HERE=%%~fI"
if not "%HERE:~90,1%"=="" (
  echo   This folder is too deep for Windows:
  echo     "%HERE%"
  echo   Move the Resumax folder somewhere shorter, such as Documents, and run setup.bat again.
  goto :fail
)

REM 1) Find Python 3.10 or newer
set PY=
call :try py -3
call :try python
call :try "%USERPROFILE%\anaconda3\python.exe"
call :try "%USERPROFILE%\miniconda3\python.exe"
if not defined PY (
  echo   Resumax needs Python 3.10 or newer, and it isn't on this computer yet.
  echo.
  echo     1. Get it from https://www.python.org/downloads/
  echo     2. While installing, tick "Add python.exe to PATH"
  echo     3. Run setup.bat again
  if /i not "%~1"=="quiet" start "" https://www.python.org/downloads/
  goto :fail
)

REM 2) Python packages in a private .venv folder
if not exist .venv\Scripts\python.exe (
  echo   [1/4] Making a private folder for Resumax's parts...
  %PY% -m venv .venv || goto :fail
)
echo   [2/4] Installing its parts (about 2 minutes)...
.venv\Scripts\python -m pip install -q --disable-pip-version-check -r requirements.txt || goto :fail
if not exist .env copy /y .env.example .env >nul

REM 3) LaTeX compiler: turns your resume into a PDF. Resumax uses its own copy, because one that's
REM    already on the computer may be missing parts. That one is only used if the download fails.
if exist bin\tectonic.exe goto :have_tex
echo   [3/4] Downloading the PDF maker (Tectonic)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-tectonic.ps1"
if exist bin\tectonic.exe goto :have_tex
where tectonic >nul 2>nul && goto :have_tex
where pdflatex >nul 2>nul && goto :have_tex
echo.
echo   Couldn't download Tectonic. Check your internet connection and run setup.bat again.
echo   Or get the Windows .zip from https://github.com/tectonic-typesetting/tectonic/releases
echo   and put tectonic.exe in the "bin" folder here.
goto :fail
:have_tex
echo   [3/4] PDF maker is ready.

echo   [4/4] Making a test resume...
.venv\Scripts\python server\warmup.py || goto :fail

if /i "%~1"=="quiet" (
  REM updating: start again in the background only if you chose that before
  if exist "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\ResumeTailor.vbs" call autostart-on.bat quiet >nul
  exit /b 0
)

echo.
echo   Everything works.
echo.
echo   Resumax has to be running for the Chrome button to work. It can start by itself,
echo   with no window, whenever you turn on this computer. You can undo this any time
echo   with autostart-off.bat.
echo.
choice /c YN /m "  Start Resumax automatically"
if errorlevel 2 goto :manual
call autostart-on.bat quiet >nul
echo.
echo   Opening Resumax in your browser...
timeout /t 4 /nobreak >nul
start "" http://127.0.0.1:8765
exit /b 0

:manual
echo.
echo   OK. Double-click start.bat whenever you want to use Resumax. Starting it now...
start "Resumax" cmd /c start.bat
exit /b 0

:try
if defined PY exit /b
%* -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>nul && set PY=%*
exit /b

:fail
echo.
echo   Setup stopped. Fix the problem above, then run setup.bat again.
if /i not "%~1"=="quiet" pause
exit /b 1
