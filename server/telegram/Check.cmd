@echo off
powershell.exe -NoProfile -File "%~dp0windows.ps1" -Check
if errorlevel 1 pause
