@echo off
setlocal
cd /d "%~dp0"
if not exist .cache mkdir .cache
node scripts\package.mjs --verify > .cache\packaging.log 2>&1
set "outcome=%errorlevel%"
type .cache\packaging.log
pause
exit /b %outcome%
