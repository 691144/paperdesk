@echo off
title PaperDesk Freeboard PWA Server
rem Serves PaperDesk on this PC only. For a phone on your Wi-Fi, run from a command prompt:  Start_PaperDesk_PWA.bat -Lan
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve_pwa.ps1" %*
