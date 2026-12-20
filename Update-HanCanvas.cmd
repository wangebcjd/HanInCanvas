@echo off
setlocal
cd /d "%~dp0"
if not exist "HanCanvas\node.exe" (
  echo Install the runtime first. See README.md.
  exit /b 1
)
if exist "package\bin\pnpm.mjs" (
  set "PATH=%CD%\package\bin;%PATH%"
  "package\bin\node.exe" "package\bin\pnpm.mjs" --config.verify-deps-before-run=false --filter @basketikun/infinite-canvas build
) else (
  call pnpm run build:cli
)
if errorlevel 1 goto failed
xcopy "apps\cli\dist\*" "HanCanvas\dist\" /E /I /Y /Q >nul || goto failed
xcopy "agent-plugins\han-canvas\*" "HanCanvas\skills\han-canvas\" /E /I /Y /Q >nul || goto failed
for %%F in (README.md Start-HanCanvas.cmd apps\cli\agent-instructions.md agent-plugins\muse\Muse.md) do (
  copy /Y "%%F" "HanCanvas\" >nul || goto failed
)
echo Updated. Run Start-HanCanvas.cmd and refresh the canvas.
exit /b 0
:failed
echo Update failed. Check the messages above.
pause
exit /b 1
