@echo off
setlocal
cd /d "%~dp0"
if exist "HanCanvas\node.exe" cd HanCanvas
if not defined COMFY_HOME set "COMFY_HOME=E:\comfyui-rocm-comfyui-rocm-112226"
if exist "..\ComfyUI\models\TTS" if not exist "%COMFY_HOME%\models\TTS" set "COMFY_HOME=%~dp0..\ComfyUI"
if not exist "%COMFY_HOME%\models\TTS" echo Check COMFY_HOME for Qwen3 TTS: "%COMFY_HOME%"
echo ComfyUI: http://127.0.0.1:8188
echo Canvas: http://127.0.0.1:17371/canvas
set "HAN_AGENT_DIR=%CD%\Agent"
echo Agent inbox: "%HAN_AGENT_DIR%\inbox"
node.exe dist\index.js serve --data-dir CanvasData --open
if errorlevel 1 pause
