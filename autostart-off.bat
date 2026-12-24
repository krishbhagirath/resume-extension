@echo off
REM Stops Resumax from starting by itself, and stops the copy running in the background now.
cd /d "%~dp0"
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
if exist "%STARTUP%\ResumeTailor.vbs" del "%STARTUP%\ResumeTailor.vbs"
powershell -NoProfile -Command "$me = (Join-Path (Get-Location).Path 'server\app.py'); Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and $_.CommandLine.ToLower().Contains($me.ToLower()) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
echo Resumax won't start by itself any more, and it has been stopped. Double-click start.bat to use it.
pause
