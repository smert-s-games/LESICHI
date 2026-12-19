@echo off
powershell.exe -NoProfile -File "%~dp0windows.ps1" -Setup
if errorlevel 1 pause
