@echo off
setlocal
title KreatorSub on your phone
rem Gives this PC's running KreatorSub a temporary https address, open only to one email address.
rem Uses Cloudflare Quick Tunnels: free, no account. Closing this window ends the access.

set "DIR=%LOCALAPPDATA%\KreatorSub"
set "EXE=%DIR%\cloudflared-2026.10.7.exe"
set "URL=https://github.com/cloudflare/cloudflared/releases/download/2026.10.7/cloudflared-windows-amd64.exe"
set "SHA=2493dbc168923bb3e59e5e7716f71deced92992eea9acd6e9d74f84ac7751343"

curl.exe -s -o nul --max-time 20 http://127.0.0.1:3000
if errorlevel 1 goto notrunning

if not exist "%DIR%" mkdir "%DIR%"
if exist "%EXE%" goto check
echo Downloading Cloudflare's tunnel program, first time only...
curl.exe -fL -o "%EXE%" "%URL%"
if errorlevel 1 goto baddownload

:check
certutil -hashfile "%EXE%" SHA256 | findstr /i "%SHA%" >nul
if errorlevel 1 goto baddownload

echo.
echo Only the email address you type here will be able to open the link.
echo Cloudflare sends a one-time code to it when you open the link on your phone.
echo.
set "MAIL="
set /p "MAIL=Your email address: "
if not defined MAIL goto nomail

echo.
echo Look below for an address ending in trycloudflare.com and open it on your phone.
echo Keep this window open while you test. Close it to end the access.
echo.
"%EXE%" tunnel --url http://127.0.0.1:3000 --allowed-mail "%MAIL%"
goto end

:notrunning
echo KreatorSub is not running. Double-click start-kreatorsub.cmd, wait until it says Ready, then run this again.
goto end

:baddownload
if exist "%EXE%" del "%EXE%"
echo The tunnel program did not download correctly, so nothing was opened. Run this again.
goto end

:nomail
echo No email address was typed, so nothing was opened.

:end
echo.
pause
