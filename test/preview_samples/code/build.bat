@echo off
REM Build script - Windows batch sample
setlocal enabledelayedexpansion

set CONFIG=Release
if not "%1"=="" set CONFIG=%1

echo Building in %CONFIG% mode...
for %%f in (src\*.cpp) do (
    echo   compiling %%~nxf
)
echo Done.
endlocal
