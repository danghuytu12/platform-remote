@echo off
title Dieu Khien Windows
if not exist "%~dp0cai-dat.ps1" (
  echo Hay giai nen ca file zip ra mot thu muc truoc, roi chay lai file nay.
  pause
  exit /b 1
)
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0cai-dat.ps1"
pause
