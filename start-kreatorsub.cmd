@echo off
cd /d "%~dp0"
where pnpm >nul 2>nul || call npm install -g pnpm@12.31.0
if not exist node_modules call pnpm install
node scripts\local.mjs --open
pause
