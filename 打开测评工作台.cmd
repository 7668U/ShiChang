@echo off
setlocal
pushd "%~dp0"
call npm.cmd run web -- --open
set "rc=%errorlevel%"
popd
if not "%rc%"=="0" pause
exit /b %rc%
