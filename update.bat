@echo off
REM Updates Resumax after you copy in new files: stops it, installs anything new, tests it, and starts it again.
cd /d "%~dp0"
echo Stopping Resumax...
powershell -NoProfile -Command "$me = (Join-Path (Get-Location).Path 'server\app.py'); Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and $_.CommandLine.ToLower().Contains($me.ToLower()) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
call setup.bat quiet || (pause & exit /b 1)
echo.
echo Updated. Last step: in Chrome, open chrome://extensions, click the reload arrow on Resumax,
echo then reload any job pages you already had open.
if not exist "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\ResumeTailor.vbs" echo Double-click start.bat to run it.
pause
