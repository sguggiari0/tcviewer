@echo off
setlocal enabledelayedexpansion
rem Build all configurations
set CONFIGS=Debug Release
for %%C in (%CONFIGS%) do (
    echo Building %%C...
    cmake --build build --config %%C || goto :error
)
if exist "dist\" rmdir /s /q dist
echo Done.
exit /b 0

:error
echo Build failed with code %ERRORLEVEL% 1>&2
exit /b 1
