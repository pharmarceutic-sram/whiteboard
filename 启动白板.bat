@echo off
chcp 65001 >nul
title 白板
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js...
  echo 将直接用浏览器打开单文件版本 ^(自动保存可能受限^)。
  start "" "dist\白板.html"
  pause
  exit /b
)

node server.js
pause
