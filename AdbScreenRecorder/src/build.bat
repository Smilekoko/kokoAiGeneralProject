@echo off
chcp 65001 >nul
echo 正在编译单文件 AdbScreenRecorder.exe ...
dotnet publish "%~dp0AdbScreenRecorder.csproj" -c Release -r win-x64 -o "%~dp0bin\publish"
if errorlevel 1 (
    echo 编译失败！
    pause
    exit /b 1
)
copy /Y "%~dp0bin\publish\AdbScreenRecorder.exe" "%~dp0..\AdbScreenRecorder.exe" >nul
echo 编译成功！已更新: %~dp0..\AdbScreenRecorder.exe
pause
