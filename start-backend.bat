@echo off
title Jakkar ERP - Backend (port 4000)
cd /d "%~dp0backend"
if not exist node_modules call npm install
if not exist .env copy .env.example .env
call npm run db:migrate
call npm run db:seed
call npm run dev
pause
