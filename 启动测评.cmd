@echo off
setlocal
pushd "%~dp0"
call npm.cmd start
set "rc=%errorlevel%"
popd
pause
exit /b %rc%
