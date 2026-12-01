@echo off
rem Starts a second Total Commander with a throwaway configuration (build\tc) in which
rem TCViewer is the only lister plugin, so that it can be tried without installing it.
rem Your own Total Commander settings are not touched. Press Ctrl+Q or F3 on a file.
setlocal
for %%I in ("%~dp0..") do set ROOT=%%~fI
set TC=%COMMANDER_PATH%
if not exist "%TC%\TOTALCMD64.EXE" set TC=%ProgramFiles%\totalcmd
if not exist "%TC%\TOTALCMD64.EXE" (echo TOTALCMD64.EXE not found & exit /b 1)
if not exist "%ROOT%\dist\TCViewer\tcviewer.wlx64" (echo Build the plugin first: build.sh & exit /b 1)
if not exist "%ROOT%\build\tc" mkdir "%ROOT%\build\tc"
> "%ROOT%\build\tc\wincmd.ini" (
    echo [ListerPlugins]
    echo 0=%ROOT%\dist\TCViewer\tcviewer.wlx64
)
start "" "%TC%\TOTALCMD64.EXE" /i="%ROOT%\build\tc\wincmd.ini" /F="%ROOT%\build\tc\wcx_ftp.ini" /L="%ROOT%\test\samples"
