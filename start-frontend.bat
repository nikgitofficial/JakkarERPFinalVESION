@echo off
title Jakkar ERP - Frontend (port 3000)
cd /d "%~dp0frontend"
if not exist node_modules call npm install
call npm run dev
pause
